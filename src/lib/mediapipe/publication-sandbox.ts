import "server-only";

import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Readable } from "node:stream";
import type { PublicationBrowserResult } from "./publication-browser.mjs";

const maxResultBytes = 32_768;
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

function parseResult(text: string): PublicationBrowserResult {
  const result = JSON.parse(text);
  if (result?.invalidImage === true) return { invalidImage: true };
  if (result?.runtimeError === true) return { runtimeError: true };
  if (!Number.isInteger(result?.width) || !Number.isInteger(result?.height) ||
    result.width < 32 || result.width > 8192 || result.height < 32 || result.height > 8192 ||
    result.width * result.height > 32_000_000 || !Array.isArray(result.landmarks) ||
    result.landmarks.length > 2 || !result.landmarks.every((pose: unknown) =>
      Array.isArray(pose) && pose.length === 33 && pose.every(point => point &&
        Number.isFinite(point.x) && Number.isFinite(point.y) &&
        ["z", "visibility", "presence"].every(field =>
          point[field] === undefined || Number.isFinite(point[field]))))) {
    throw new Error("Invalid publication sandbox result");
  }
  return { width: result.width, height: result.height, landmarks: result.landmarks };
}

export async function runPublicationSandbox(
  snapshotId: string, image: Uint8Array, signal: AbortSignal,
): Promise<PublicationBrowserResult> {
  const [{ Sandbox }, runner] = await Promise.all([
    import("@vercel/sandbox"),
    readFile(resolve("src/lib/mediapipe/publication-browser.mjs")),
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
