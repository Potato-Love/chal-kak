import "server-only";

import { resolve } from "node:path";
import type { Browser } from "playwright-core";
import type { Landmark } from "../../types/pose";

const runtimeOrigin = "http://publication-validator.invalid";
const validationTimeoutMs = 15_000;
const maxDimension = 8192;
const maxPixels = 32_000_000;
const visionPath = resolve("node_modules/@mediapipe/tasks-vision");
const modelPath = resolve("public/models/pose_landmarker_full.task");
const wasmAssets = new Set([
  "vision_wasm_internal.js",
  "vision_wasm_internal.wasm",
  "vision_wasm_module_internal.js",
  "vision_wasm_module_internal.wasm",
  "vision_wasm_nosimd_internal.js",
  "vision_wasm_nosimd_internal.wasm",
]);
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

const runtimeScript = `
  import { FilesetResolver, PoseLandmarker } from "/vision.mjs";

  async function detect() {
    const image = new Image();
    image.src = "/input.jpg";
    try {
      await image.decode();
    } catch {
      return { invalidImage: true };
    }
    const { naturalWidth: width, naturalHeight: height } = image;
    if (width < 32 || height < 32 || width > ${maxDimension} || height > ${maxDimension} || width * height > ${maxPixels}) {
      return { invalidImage: true };
    }
    const files = await FilesetResolver.forVisionTasks("/wasm");
    const detector = await PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: "/pose.task" },
      runningMode: "IMAGE",
      numPoses: 2,
    });
    try {
      return { width, height, landmarks: detector.detect(image).landmarks };
    } finally {
      detector.close();
    }
  }

  window.result = await detect().catch(() => ({ runtimeError: true }));
`;

export async function detectPublicationImagePose(image: Uint8Array, signal: AbortSignal): Promise<PoseResult> {
  validateJpegDimensions(image);
  const executablePath = process.env.CHALKAK_VALIDATION_CHROMIUM_PATH?.trim();
  if (!executablePath || validationInProgress) throw new Error("Publication pose validator unavailable");
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(validationTimeoutMs)]);
  deadline.throwIfAborted();
  validationInProgress = true;
  let browser: Browser | undefined;
  const closeBrowser = () => { void browser?.close().catch(() => {}); };
  deadline.addEventListener("abort", closeBrowser, { once: true });

  try {
    const { chromium } = await import("playwright-core");
    deadline.throwIfAborted();
    // Keep storage credentials out of the image decoder's process environment.
    const env = Object.fromEntries(["PATH", "HOME", "TMPDIR", "TMP", "TEMP", "SystemRoot"].map(name =>
      [name, process.env[name]]).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    browser = await chromium.launch({
      executablePath,
      env,
      args: ["--disable-background-networking"],
      chromiumSandbox: true,
      timeout: validationTimeoutMs,
    });
    deadline.throwIfAborted();
    const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false });
    await context.route("**/*", async route => {
      const requestUrl = new URL(route.request().url());
      if (requestUrl.origin !== runtimeOrigin || route.request().method() !== "GET") return route.abort();
      const path = requestUrl.pathname;
      switch (path) {
        case "/":
          return route.fulfill({
            contentType: "text/html",
            headers: { "Content-Security-Policy": "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; img-src 'self'; connect-src 'self'" },
            body: '<!doctype html><script type="module" src="/detect.mjs"></script>',
          });
        case "/detect.mjs":
          return route.fulfill({ contentType: "text/javascript", body: runtimeScript });
        case "/vision.mjs":
          return route.fulfill({ contentType: "text/javascript", path: resolve(visionPath, "vision_bundle.mjs") });
        case "/input.jpg":
          return route.fulfill({ contentType: "image/jpeg", body: Buffer.from(image) });
        case "/pose.task":
          return route.fulfill({ contentType: "application/octet-stream", path: modelPath });
      }
      const asset = path.slice("/wasm/".length);
      if (path.startsWith("/wasm/") && wasmAssets.has(asset)) {
        const contentType = asset.endsWith(".wasm") ? "application/wasm" : "text/javascript";
        return route.fulfill({ contentType, path: resolve(visionPath, "wasm", asset) });
      }
      return route.abort();
    });
    const page = await context.newPage();
    await page.goto(runtimeOrigin, { waitUntil: "domcontentloaded", timeout: validationTimeoutMs });
    const handle = await page.waitForFunction(() => (window as Window & { result?: RuntimeResult }).result, undefined, {
      timeout: validationTimeoutMs,
    });
    const result = await handle.jsonValue() as RuntimeResult;
    deadline.throwIfAborted();
    if ("invalidImage" in result) throw new InvalidPublicationImage();
    if ("runtimeError" in result) throw new Error("Publication pose model unavailable");
    return result;
  } finally {
    deadline.removeEventListener("abort", closeBrowser);
    try {
      await browser?.close();
    } finally {
      validationInProgress = false;
    }
  }
}
