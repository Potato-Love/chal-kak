import { resolve } from "node:path";

const runtimeOrigin = "http://publication-validator.invalid";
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

export async function runPublicationBrowser(image, { executablePath, deadline, timeout }) {
  const { chromium } = await import("playwright-core");
  deadline.throwIfAborted();
  // The browser process never inherits application credentials.
  const env = Object.fromEntries([
    "PATH", "HOME", "TMPDIR", "TMP", "TEMP", "SystemRoot", "PLAYWRIGHT_BROWSERS_PATH",
  ].map(name => [name, process.env[name]]).filter(([, value]) => typeof value === "string"));
  let browser;
  const close = () => { void browser?.close().catch(() => {}); };
  deadline.addEventListener("abort", close, { once: true });
  try {
    browser = await chromium.launch({
      executablePath,
      env,
      args: ["--disable-background-networking"],
      chromiumSandbox: true,
      timeout,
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
    await page.goto(runtimeOrigin, { waitUntil: "domcontentloaded", timeout });
    const handle = await page.waitForFunction(() => window.result, undefined, {
      timeout,
    });
    const result = await handle.jsonValue();
    deadline.throwIfAborted();
    return result;
  } finally {
    deadline.removeEventListener("abort", close);
    await browser?.close();
  }
}
