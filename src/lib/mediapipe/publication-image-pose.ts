import "server-only";

import type { Landmark } from "../../types/pose";
import { runPublicationBrowser } from "./publication-browser.mjs";
import { runPublicationSandbox } from "./publication-sandbox";

const maxDimension = 8192;
const maxPixels = 32_000_000;
const startOfFrame = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

type PoseResult = { width: number; height: number; landmarks: Landmark[][] };
type RuntimeResult = PoseResult | { invalidImage: true } | { runtimeError: true };

let validationInProgress = false;

export class InvalidPublicationImage extends Error {}

function validateJpegDimensions(image: Uint8Array) {
  if (image[0] !== 0xff || image[1] !== 0xd8) throw new InvalidPublicationImage();
  // Inspect the frame header before handing untrusted dimensions to a decoder.
  for (let offset = 2; offset + 3 < image.length;) {
    if (image[offset++] !== 0xff) break;
    while (image[offset] === 0xff) offset++;
    const marker = image[offset++];
    if (marker === 0xda || marker === 0xd9 || offset + 1 >= image.length) break;
    const length = (image[offset] << 8) | image[offset + 1];
    if (length < 2 || offset + length > image.length) break;
    if (startOfFrame.has(marker)) {
      if (length < 8) break;
      const height = (image[offset + 3] << 8) | image[offset + 4];
      const width = (image[offset + 5] << 8) | image[offset + 6];
      if (width < 32 || height < 32 || width > maxDimension || height > maxDimension || width * height > maxPixels) break;
      return;
    }
    offset += length;
  }
  throw new InvalidPublicationImage();
}

export async function detectPublicationImagePose(image: Uint8Array, signal: AbortSignal): Promise<PoseResult> {
  validateJpegDimensions(image);
  const snapshotId = process.env.CHALKAK_PUBLICATION_SANDBOX_SNAPSHOT?.trim();
  const executablePath = process.env.CHALKAK_VALIDATION_CHROMIUM_PATH?.trim();
  if ((!snapshotId && (process.env.VERCEL === "1" || !executablePath)) || validationInProgress) {
    throw new Error("Publication pose validator unavailable");
  }
  const timeout = snapshotId ? 18_000 : 15_000;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
  deadline.throwIfAborted();
  validationInProgress = true;
  try {
    const result: RuntimeResult = snapshotId
      ? await runPublicationSandbox(snapshotId, image, deadline)
      : await runPublicationBrowser(image, { executablePath, deadline, timeout });
    deadline.throwIfAborted();
    if ("invalidImage" in result) throw new InvalidPublicationImage();
    if ("runtimeError" in result) throw new Error("Publication pose model unavailable");
    return result;
  } finally {
    validationInProgress = false;
  }
}
