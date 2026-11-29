import type { PoseLandmarker } from "@mediapipe/tasks-vision";
import { createPoseLandmarker } from "./pose-landmarker";

let detectorPromise: Promise<PoseLandmarker> | undefined;

export async function detectImagePose(image: HTMLImageElement) {
  detectorPromise ??= createPoseLandmarker("IMAGE", 2).catch(error => {
    detectorPromise = undefined;
    throw error;
  });
  return (await detectorPromise).detect(image);
}
