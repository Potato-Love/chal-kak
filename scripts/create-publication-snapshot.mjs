import { readFile } from "node:fs/promises";
import { Sandbox } from "@vercel/sandbox";

const repository = new URL("../", import.meta.url);
const lock = JSON.parse(await readFile(new URL("package-lock.json", repository), "utf8"));
const playwrightVersion = lock.packages["node_modules/playwright-core"].version;
const vision = "node_modules/@mediapipe/tasks-vision";
const browserPath = "/vercel/sandbox/.cache/ms-playwright";
const faceRegionPath = "src/lib/mediapipe/face-region.mjs";
const assetPaths = [
  `${vision}/vision_bundle.mjs`,
  `${vision}/wasm/vision_wasm_internal.js`,
  `${vision}/wasm/vision_wasm_internal.wasm`,
  `${vision}/wasm/vision_wasm_module_internal.js`,
  `${vision}/wasm/vision_wasm_module_internal.wasm`,
  `${vision}/wasm/vision_wasm_nosimd_internal.js`,
  `${vision}/wasm/vision_wasm_nosimd_internal.wasm`,
  "public/models/pose_landmarker_full.task",
  "public/models/face_landmarker.task",
  faceRegionPath,
];
const assets = await Promise.all(assetPaths.map(async (path) => ({
  path,
  content: await readFile(new URL(path, repository)),
})));

const sandbox = await Sandbox.create({ image: "vercel/sandbox/node:22", timeout: 10 * 60 * 1000 });
let snapshotted = false;
try {
  await run("install Playwright", "npm", [
    "install", "--no-package-lock", "--ignore-scripts", "--no-audit", "--no-fund",
    `playwright-core@${playwrightVersion}`,
  ]);
  await run("install Chromium and system packages", "node", [
    "node_modules/playwright-core/cli.js", "install", "--with-deps", "chromium", "--only-shell",
  ]);
  await sandbox.writeFiles([
    ...assets,
    {
      path: "publication-browser.mjs",
      content: await readFile(new URL("src/lib/mediapipe/publication-browser.mjs", repository)),
    },
    {
      path: "publication-smoke.jpg",
      content: await readFile(new URL("public/references/pose-practice.jpg", repository)),
    },
  ]);

  await sandbox.update({ networkPolicy: "deny-all" });
  await run("verify MediaPipe in sandboxed Chromium", "node", [
    "--input-type=module", "-e",
    `import { readFile } from "node:fs/promises";
    import { runPublicationBrowser } from "./publication-browser.mjs";
    if (process.getuid() === 0) throw new Error("Chromium must run as an unprivileged user");
    const result = await runPublicationBrowser(await readFile("publication-smoke.jpg"), {
      deadline: AbortSignal.timeout(12000), timeout: 12000,
    });
    if (result.landmarks?.length !== 1 || result.landmarks[0].length !== 33 ||
        result.faceLandmarks?.length !== 1 || result.faceLandmarks[0].length !== 478 ||
        result.faceBlendshapes?.length !== 1) {
      throw new Error("Publication fixture did not yield a single pose and face");
    }`,
  ]);
  await run("remove the smoke fixture and runner", "rm", ["publication-smoke.jpg", "publication-browser.mjs", faceRegionPath]);

  const snapshot = await sandbox.snapshot();
  if (snapshot.status !== "created") throw new Error("Publication snapshot creation failed");
  snapshotted = true;
  console.log(snapshot.snapshotId);
} finally {
  if (!snapshotted) await sandbox.delete({ signal: AbortSignal.timeout(5_000) }).catch(() => {});
}

async function run(step, cmd, args) {
  console.error(step);
  const result = await sandbox.runCommand({
    cmd,
    args,
    sudo: false,
    env: { PLAYWRIGHT_BROWSERS_PATH: browserPath },
  });
  if (result.exitCode !== 0) {
    console.error((await result.stderr()).slice(-4000));
    throw new Error(`Could not ${step} (exit ${result.exitCode})`);
  }
}
