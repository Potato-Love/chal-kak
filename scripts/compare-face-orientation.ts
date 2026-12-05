import { resolve } from "node:path";
import { chromium } from "playwright-core";
import { decomposeFaceMatrix } from "../src/features/orientation/face-matrix-experiment";
import { readFaceSample } from "../src/features/orientation/face-analysis";
import { validateAdaptiveReference } from "../src/features/reference/adaptive-reference";

type VisionWindow = Window & { vision: typeof import("@mediapipe/tasks-vision") };

const inputs = process.argv.slice(2);
if (!inputs.length) throw new Error("Pass one or more local reference image paths.");
const origin = "http://face-orientation.test";
const executablePath = process.env.CHALKAK_VALIDATION_CHROMIUM_PATH;
const browser = await chromium.launch({
  executablePath, chromiumSandbox: true,
  env: Object.fromEntries(["PATH", "HOME", "TMPDIR"].flatMap(key => process.env[key] ? [[key, process.env[key]]] : [])),
  args: ["--disable-background-networking"],
});
try {
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === "/") return route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><title>Face measurement</title><script type="module">import * as vision from "/vision.mjs";window.vision=vision;</script>',
    });
    if (url.pathname === "/vision.mjs") return route.fulfill({
      path: resolve("node_modules/@mediapipe/tasks-vision/vision_bundle.mjs"), contentType: "text/javascript",
    });
    if (url.pathname.startsWith("/wasm/") && /^\/wasm\/vision_wasm_\w+\.(js|wasm)$/.test(url.pathname)) {
      return route.fulfill({ path: resolve("node_modules/@mediapipe/tasks-vision", url.pathname.slice(1)) });
    }
    if (url.pathname === "/face.task") return route.fulfill({ path: resolve("public/models/face_landmarker.task") });
    if (url.pathname === "/pose.task") return route.fulfill({ path: resolve("public/models/pose_landmarker_full.task") });
    const index = /^\/image\/(\d+)$/.exec(url.pathname)?.[1];
    if (index !== undefined && inputs[Number(index)]) return route.fulfill({ path: resolve(inputs[Number(index)]) });
    return route.abort();
  });
  const page = await context.newPage();
  await page.goto(origin);
  const measurements = await page.evaluate(async count => {
    const { FaceLandmarker, FilesetResolver, PoseLandmarker } = (window as unknown as VisionWindow).vision;
    const files = await FilesetResolver.forVisionTasks("/wasm");
    const faceOptions = { baseOptions: { modelAssetPath: "/face.task" }, numFaces: 2, outputFaceBlendshapes: true };
    const baseline = await FaceLandmarker.createFromOptions(files, faceOptions);
    const experiment = await FaceLandmarker.createFromOptions(files, { ...faceOptions, outputFacialTransformationMatrixes: true });
    const pose = await PoseLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: "/pose.task" }, numPoses: 2 });
    try {
      const results = [];
      for (let index = 0; index < count; index++) {
        const image = new Image();
        image.src = `/image/${index}`;
        await image.decode();
        const base = experiment.detect(image);
        const body = pose.detect(image);
        const canvas = document.createElement("canvas");
        const { naturalWidth: width, naturalHeight: height } = image;
        canvas.width = width;
        canvas.height = height;
        const g = canvas.getContext("2d")!;
        const face = base.faceLandmarks[0];
        const centerX = (face?.[1].x ?? 0.5) * width;
        const centerY = (face?.[1].y ?? 0.5) * height;
        const repeat = (model: typeof experiment, source: HTMLImageElement | HTMLCanvasElement) => {
          const duration = [];
          let result = model.detect(source);
          for (let i = 0; i < 5; i++) {
            const start = performance.now();
            result = model.detect(source);
            duration.push(performance.now() - start);
          }
          return { result, duration };
        };
        for (const variant of ["original", "roll+15", "roll-15", "mirror", "half-size", "crop-192", "cover-cheek"]) {
          const crop = variant === "crop-192";
          if (crop && !face) continue;
          canvas.width = crop ? 192 : width;
          canvas.height = crop ? 192 : height;
          g.fillStyle = "#808080";
          g.fillRect(0, 0, canvas.width, canvas.height);
          g.save();
          if (crop && face) {
            const size = Math.max(Math.abs(face[454].x - face[234].x) * width, Math.abs(face[152].y - face[10].y) * height) * 1.75;
            g.drawImage(image, centerX - size / 2, centerY - size / 2, size, size, 0, 0, 192, 192);
          } else {
            g.translate(centerX, centerY);
            if (variant === "roll+15" || variant === "roll-15") g.rotate((variant === "roll+15" ? 1 : -1) * Math.PI / 12);
            if (variant === "mirror") g.scale(-1, 1);
            if (variant === "half-size") g.scale(0.5, 0.5);
            g.drawImage(image, -centerX, -centerY);
            if (variant === "cover-cheek" && face) {
              const cheek = face[454];
              const radius = Math.abs(cheek.x - face[234].x) * width / 4;
              g.fillRect(cheek.x * width - centerX - radius, cheek.y * height - centerY - radius, radius * 2, radius * 2);
            }
          }
          g.restore();
          const source = variant === "original" ? image : canvas;
          const without = repeat(baseline, source);
          const withMatrix = repeat(experiment, source);
          results.push({
            index, variant, frame: { width: canvas.width, height: canvas.height },
            landmarks: withMatrix.result.faceLandmarks,
            blendshapes: withMatrix.result.faceBlendshapes,
            matrices: withMatrix.result.facialTransformationMatrixes,
            withoutMs: without.duration, withMs: withMatrix.duration,
            body: variant === "original" ? body : undefined,
          });
        }
      }
      return results;
    } finally {
      baseline.close();
      experiment.close();
      pose.close();
    }
  }, inputs.length);
  for (const row of measurements) {
    const sample = row.landmarks.length === 1
      ? readFaceSample(row.landmarks[0], row.blendshapes[0]?.categories ?? [], row.frame) : undefined;
    const matrix = row.matrices.length === 1 ? decomposeFaceMatrix(row.matrices[0]) : undefined;
    const validation = row.body && validateAdaptiveReference("fixture", "experiment", row.frame, row.body.landmarks,
      row.body.worldLandmarks, { count: row.landmarks.length, sample });
    console.log(JSON.stringify({
      input: inputs[row.index], variant: row.variant, faceCount: row.landmarks.length,
      landmarks: sample?.direction, matrix, withoutMs: row.withoutMs, withMs: row.withMs,
      reference: validation && (validation.ok ? validation.reference.kind : validation.reason),
    }));
  }
} finally {
  await browser.close();
}
