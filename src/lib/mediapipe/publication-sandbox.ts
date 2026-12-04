import "server-only";

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import type { FaceBlendshape } from "../../types/face";
import type { Landmark } from "../../types/pose";
import type { PublicationBrowserResult } from "./publication-browser.mjs";

// Allow two 478-point face meshes and two 33-point pose/pose-world pairs.
const maxResultBytes = 112 * 1024;
const sandboxLifetimeMs = 30_000;
const jobTimeoutMs = 12_000;
const job = `
  import { readFile, writeFile } from "node:fs/promises";
  import { runPublicationBrowser } from "./publication-browser.mjs";

  const result = await runPublicationBrowser(await readFile("publication-input.jpg"), {
    deadline: AbortSignal.timeout(${jobTimeoutMs}),
    timeout: ${jobTimeoutMs},
  });
  await writeFile("publication-result.json", JSON.stringify(result), { mode: 0o600 });
`;

function isLandmark(point: unknown): point is Landmark {
  if (!point || typeof point !== "object") return false;
  const value = point as Partial<Landmark>;
  return Number.isFinite(value.x) && Number.isFinite(value.y)
    && [value.z, value.visibility, value.presence].every(field => field === undefined || Number.isFinite(field));
}

function isLandmarkGroups(groups: unknown, groupSize: number): groups is Landmark[][] {
  return Array.isArray(groups) && groups.length <= 2 && groups.every(group =>
    Array.isArray(group) && group.length === groupSize && group.every(isLandmark));
}

function isBlinkGroups(groups: unknown, faceCount: number): groups is FaceBlendshape[][] {
  return Array.isArray(groups) && groups.length === faceCount && groups.every(group =>
    Array.isArray(group) && group.length <= 2 && group.every(shape => shape &&
      (shape.categoryName === "eyeBlinkLeft" || shape.categoryName === "eyeBlinkRight")
      && Number.isFinite(shape.score) && shape.score >= 0 && shape.score <= 1)
      && new Set(group.map(shape => shape.categoryName)).size === group.length);
}

function parseResult(text: string): PublicationBrowserResult {
  const result = JSON.parse(text);
  if (result?.invalidImage === true) return { invalidImage: true };
  if (result?.runtimeError === true) return { runtimeError: true };
  if (!Number.isInteger(result?.width) || !Number.isInteger(result?.height) ||
    result.width < 32 || result.width > 8192 || result.height < 32 || result.height > 8192 ||
    result.width * result.height > 32_000_000 ||
    !isLandmarkGroups(result.landmarks, 33) || !isLandmarkGroups(result.worldLandmarks, 33) ||
    result.worldLandmarks.length !== result.landmarks.length || !isLandmarkGroups(result.faceLandmarks, 478) ||
    !isBlinkGroups(result.faceBlendshapes, result.faceLandmarks.length)) {
    throw new Error("Invalid publication sandbox result");
  }
  const { width, height, landmarks, worldLandmarks, faceLandmarks, faceBlendshapes } = result;
  return { width, height, landmarks, worldLandmarks, faceLandmarks, faceBlendshapes };
}

export async function runPublicationSandbox(
  snapshotId: string, image: Uint8Array, signal: AbortSignal,
): Promise<PublicationBrowserResult> {
  const faceRegionPath = "src/lib/mediapipe/face-region.mjs";
  const [{ Sandbox }, runner, faceRegion] = await Promise.all([
    import("@vercel/sandbox"),
    readFile(resolve("src/lib/mediapipe/publication-browser.mjs")),
    readFile(resolve(faceRegionPath)),
  ]);
  signal.throwIfAborted();
  const sandbox = await Sandbox.create({
    source: { type: "snapshot", snapshotId },
    persistent: false,
    networkPolicy: "deny-all",
    resources: { vcpus: 1 },
    timeout: sandboxLifetimeMs,
    signal,
  });

  try {
    const session = sandbox.currentSession();
    await session.writeFiles([
      { path: "publication-browser.mjs", content: runner },
      { path: faceRegionPath, content: faceRegion },
      { path: "publication-input.jpg", content: image, mode: 0o600 },
      { path: "publication-job.mjs", content: job },
    ], { signal });
    const command = await session.runCommand({
      cmd: "node",
      args: ["publication-job.mjs"],
      env: { PLAYWRIGHT_BROWSERS_PATH: "/vercel/sandbox/.cache/ms-playwright" },
      timeoutMs: jobTimeoutMs,
      signal,
    });
    if (command.exitCode !== 0) throw new Error("Publication sandbox verification failed");
    const source = await session.readFile({ path: "publication-result.json" }, { signal });
    if (!source) throw new Error("Publication sandbox result missing");
    const stream = source as Readable;
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of stream) {
      signal.throwIfAborted();
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      length += bytes.length;
      if (length > maxResultBytes) throw new Error("Publication sandbox result too large");
      chunks.push(bytes);
    }
    signal.throwIfAborted();
    return parseResult(Buffer.concat(chunks).toString("utf8"));
  } finally {
    // Cleanup has its own budget. The ephemeral session expires even if the API is unavailable.
    await sandbox.delete({ signal: AbortSignal.timeout(2_000) }).catch(() => {});
  }
}
