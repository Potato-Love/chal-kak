import { resolve } from "node:path";

const runtimeOrigin = "http://publication-validator.invalid";
const maxDimension = 8192;
const maxPixels = 32_000_000;
const visionPath = resolve("node_modules/@mediapipe/tasks-vision");
const faceRegionPath = resolve("src/lib/mediapipe/face-region.mjs");
const poseModelPath = resolve("public/models/pose_landmarker_full.task");
const faceModelPath = resolve("public/models/face_landmarker.task");
const wasmAssets = new Set([
  "vision_wasm_internal.js",
  "vision_wasm_internal.wasm",
  "vision_wasm_module_internal.js",
  "vision_wasm_module_internal.wasm",
  "vision_wasm_nosimd_internal.js",
  "vision_wasm_nosimd_internal.wasm",
]);
const runtimeScript = `
  import { FaceLandmarker, FilesetResolver, PoseLandmarker } from "/vision.mjs";
  import { faceCropResolution, faceDetectionCrop, mapCroppedFaceLandmarks, normalizeFaceLandmarks } from "/face-region.mjs";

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
    const poseDetector = await PoseLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: "/pose.task" },
      runningMode: "IMAGE",
      numPoses: 2,
    });
    let pose;
    try {
      pose = poseDetector.detect(image);
    } finally {
      poseDetector.close();
    }
    const faceDetector = await FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: "/face.task" },
      runningMode: "IMAGE",
      numFaces: 2,
      outputFaceBlendshapes: true,
    });
    try {
      const frame = { width, height };
      let face = faceDetector.detect(image);
      let crop;
      if (face.faceLandmarks.length === 0 && pose.landmarks.length === 1) {
        crop = faceDetectionCrop({ frame, landmarks: pose.landmarks[0] });
        if (crop) {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = faceCropResolution;
          const context = canvas.getContext("2d", { alpha: false });
          if (!context) throw new Error("Publication face canvas unavailable");
          context.drawImage(image, crop.x, crop.y, crop.size, crop.size, 0, 0, canvas.width, canvas.height);
          face = faceDetector.detect(canvas);
        }
      }
      return {
        width, height, landmarks: pose.landmarks, worldLandmarks: pose.worldLandmarks,
        faceLandmarks: face.faceLandmarks.map(points => {
          const mapped = crop ? mapCroppedFaceLandmarks(points, frame, crop) : points;
          return normalizeFaceLandmarks(mapped).map(({ x, y, presence, visibility }) => ({ x, y, presence, visibility }));
        }),
        faceBlendshapes: face.faceLandmarks.map((_, index) => (face.faceBlendshapes[index]?.categories ?? [])
          .filter(({ categoryName }) => categoryName === "eyeBlinkLeft" || categoryName === "eyeBlinkRight")
          .map(({ categoryName, score }) => ({ categoryName, score }))),
      };
    } finally {
      faceDetector.close();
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
        case "/face-region.mjs":
          return route.fulfill({ contentType: "text/javascript", path: faceRegionPath });
        case "/vision.mjs":
          return route.fulfill({ contentType: "text/javascript", path: resolve(visionPath, "vision_bundle.mjs") });
        case "/input.jpg":
          return route.fulfill({ contentType: "image/jpeg", body: Buffer.from(image) });
        case "/pose.task":
          return route.fulfill({ contentType: "application/octet-stream", path: poseModelPath });
        case "/face.task":
          return route.fulfill({ contentType: "application/octet-stream", path: faceModelPath });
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
