import { faceCropResolution } from "./face-region.mjs";
import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import { faceDetectionCrop, mapCroppedFaceLandmarks, readFaceSample } from "../../features/orientation/face-analysis";
import type { FaceSample } from "../../types/face";
import type { PoseData } from "../../types/pose";

export async function createFaceLandmarker(runningMode: "IMAGE" | "VIDEO") {
  const { FilesetResolver, FaceLandmarker } = await import("@mediapipe/tasks-vision");
  const files = await FilesetResolver.forVisionTasks("/mediapipe");
  return FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: "/models/face_landmarker.task" },
    runningMode,
    numFaces: 2,
    outputFaceBlendshapes: true,
  });
}

let imageModel: Promise<FaceLandmarker> | undefined;
let imageModelInstance: FaceLandmarker | undefined;

export class FaceCropInferenceError extends Error {}

export function releaseFailedImageFaceLandmarker(model: FaceLandmarker) {
  if (imageModelInstance !== model) return;
  imageModel = undefined;
  imageModelInstance = undefined;
  model.close();
}

export function getImageFaceLandmarker() {
  imageModel ??= createFaceLandmarker("IMAGE").then(model => (imageModelInstance = model)).catch(error => {
    imageModel = undefined;
    throw error;
  });
  return imageModel;
}

export function detectFaceSample(
  model: FaceLandmarker,
  source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
  frame: PoseData["frame"],
  timestamp?: number,
): { count: number; sample?: FaceSample } {
  const result = timestamp === undefined ? model.detect(source) : model.detectForVideo(source, timestamp);
  const count = result.faceLandmarks.length;
  if (count !== 1) return { count };
  return {
    count,
    sample: readFaceSample(result.faceLandmarks[0], result.faceBlendshapes[0]?.categories ?? [], frame),
  };
}

export function detectFaceForFrame(
  model: FaceLandmarker,
  source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
  frame: PoseData["frame"],
  pose?: PoseData,
  timestamp?: number,
  cropModel?: FaceLandmarker,
  cropContext?: CanvasRenderingContext2D | null,
): { count: number; sample?: FaceSample } {
  const full = detectFaceSample(model, source, frame, timestamp);
  if (full.count !== 0 || !pose || (timestamp !== undefined && !cropModel)) return full;
  const crop = faceDetectionCrop(pose);
  const context = crop && (cropContext ?? createFaceContext());
  if (!crop || !context) return full;
  context.drawImage(source, crop.x, crop.y, crop.size, crop.size, 0, 0, context.canvas.width, context.canvas.height);
  let result;
  try {
    result = (cropModel ?? model).detect(context.canvas);
  } catch (error) {
    if (cropModel) throw new FaceCropInferenceError("Cropped face inference failed", { cause: error });
    throw error;
  }
  const count = result.faceLandmarks.length;
  return count === 1 ? {
    count,
    sample: readFaceSample(mapCroppedFaceLandmarks(result.faceLandmarks[0], frame, crop), result.faceBlendshapes[0]?.categories ?? [], frame),
  } : { count };
}

/** An unavailable optional face model leaves valid body analysis usable and retryable. */
export function estimateAdaptiveReferenceFace(image: HTMLImageElement, pose?: PoseData, signal?: AbortSignal) {
  type Detection = ReturnType<typeof detectFaceForFrame>;
  return new Promise<Detection | undefined>(resolve => {
    if (signal?.aborted) return resolve(undefined);
    let finished = false;
    function finish(result?: Detection) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      resolve(result);
    }
    const cancel = () => finish();
    const timer = setTimeout(cancel, 1800);
    signal?.addEventListener("abort", cancel, { once: true });
    void getImageFaceLandmarker().then(model => {
      if (finished) return;
      try {
        finish(detectFaceForFrame(model, image, { width: image.naturalWidth, height: image.naturalHeight }, pose));
      } catch {
        releaseFailedImageFaceLandmarker(model);
        finish();
      }
    }).catch(cancel);
  });
}

export function createFaceContext() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = faceCropResolution;
  return canvas.getContext("2d", { alpha: false });
}
