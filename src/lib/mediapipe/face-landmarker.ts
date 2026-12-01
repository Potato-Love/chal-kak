import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import { faceSubject, readFaceDirection } from "../../features/orientation/face-direction";
import type { FaceDirection, PoseData } from "../../types/pose";

export async function createFaceLandmarker(runningMode: "IMAGE" | "VIDEO") {
  const { FilesetResolver, FaceLandmarker } = await import("@mediapipe/tasks-vision");
  const files = await FilesetResolver.forVisionTasks("/mediapipe");
  return FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: "/models/face_landmarker.task" },
    runningMode,
    numFaces: 2,
    outputFaceBlendshapes: runningMode === "IMAGE",
  });
}

let imageModel: Promise<FaceLandmarker> | undefined;

export function getImageFaceLandmarker() {
  imageModel ??= createFaceLandmarker("IMAGE").catch(error => {
    imageModel = undefined;
    throw error;
  });
  return imageModel;
}

export function detectFaceDirection(
  model: FaceLandmarker,
  context: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLVideoElement,
  subject: NonNullable<ReturnType<typeof faceSubject>>,
  timestamp?: number,
): FaceDirection | undefined {
  const { x, y, width, height, eyeGap } = subject;
  const size = Math.min(width, height, Math.max(92, 5 * eyeGap));
  const left = Math.max(0, Math.min(width - size, x - size / 2));
  const top = Math.max(0, Math.min(height - size, y - size * 0.55));
  context.drawImage(source, left, top, size, size, 0, 0, context.canvas.width, context.canvas.height);
  const result = timestamp === undefined
    ? model.detect(context.canvas)
    : model.detectForVideo(context.canvas, timestamp);
  if (result.faceLandmarks.length !== 1) return;
  return readFaceDirection(result.faceLandmarks[0], { x: left, y: top, size }, subject);
}

export function createFaceContext() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 192;
  return canvas.getContext("2d", { alpha: false });
}

export async function estimateReferenceFace(
  image: HTMLImageElement,
  pose: PoseData,
  signal?: AbortSignal,
): Promise<{ direction?: FaceDirection } | undefined> {
  const subject = faceSubject(pose);
  if (signal?.aborted) return;
  if (!subject) return {};
  // Face initialization is optional and must not hold up a valid pose indefinitely.
  return new Promise(resolve => {
    let finished = false;
    function finish(result?: { direction?: FaceDirection }) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", cancel);
      resolve(result);
    }
    const cancel = () => finish();
    const timeout = setTimeout(cancel, 1800);
    signal?.addEventListener("abort", cancel, { once: true });
    void getImageFaceLandmarker().then(model => {
      if (finished) return;
      const context = createFaceContext();
      finish(context ? { direction: detectFaceDirection(model, context, image, subject) } : undefined);
    }).catch(cancel);
  });
}
