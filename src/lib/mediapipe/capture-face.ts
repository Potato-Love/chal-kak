import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import type { EyeStatus } from "../../types/capture-diagnostics";
import type { PoseData } from "../../types/pose";
import { usableLandmark } from "../../features/matching/match-policy";

const faceWaitMs = 1800;
let faceModel: Promise<FaceLandmarker> | undefined;

function getFaceModel() {
  faceModel ??= (async () => {
    const { FilesetResolver, FaceLandmarker } = await import("@mediapipe/tasks-vision");
    const files = await FilesetResolver.forVisionTasks("/mediapipe");
    return FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: "/models/face_landmarker.task" },
      runningMode: "IMAGE",
      numFaces: 2,
      outputFaceBlendshapes: true,
    });
  })().catch(error => {
    faceModel = undefined;
    throw error;
  });
  return faceModel;
}

export function classifyBlink(left: number | undefined, right: number | undefined): EyeStatus {
  if (left === undefined || right === undefined || !Number.isFinite(left) || !Number.isFinite(right) ||
      left < 0 || right < 0 || left > 1 || right > 1) return "unavailable";
  if (Math.max(left, right) >= 0.66) return "closed";
  return Math.max(left, right) <= 0.35 ? "open" : "unavailable";
}

export function estimateCaptureEyes(
  frame: HTMLCanvasElement,
  pose: PoseData | undefined,
  signal: AbortSignal,
): Promise<EyeStatus> {
  if (signal.aborted || !pose) return Promise.resolve("unavailable");
  const nose = pose.landmarks[0];
  const leftEye = pose.landmarks[2];
  const rightEye = pose.landmarks[5];
  if (!usableLandmark(nose, 0.65) || !usableLandmark(leftEye, 0.65) || !usableLandmark(rightEye, 0.65)) {
    return Promise.resolve("unavailable");
  }
  const eyeGap = Math.hypot((leftEye.x - rightEye.x) * frame.width, (leftEye.y - rightEye.y) * frame.height);
  if (eyeGap < 20 || nose.x < 0 || nose.x > 1 || nose.y < 0 || nose.y > 1) return Promise.resolve("unavailable");
  const noseX = nose.x * frame.width;
  const noseY = nose.y * frame.height;
  const side = Math.min(frame.width, frame.height, Math.max(110, 5 * eyeGap));
  const cropLeft = Math.max(0, Math.min(frame.width - side, noseX - side / 2));
  const cropTop = Math.max(0, Math.min(frame.height - side, noseY - side * 0.55));

  return new Promise(resolve => {
    let finished = false;
    function finish(status: EyeStatus) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      resolve(status);
    }
    const abort = () => finish("unavailable");
    const timer = setTimeout(abort, faceWaitMs);
    signal.addEventListener("abort", abort, { once: true });

    void getFaceModel().then(model => {
      if (finished) return;
      const faceCrop = document.createElement("canvas");
      faceCrop.width = faceCrop.height = Math.min(256, Math.round(side));
      const context = faceCrop.getContext("2d");
      if (!context) return finish("unavailable");
      context.drawImage(frame, cropLeft, cropTop, side, side, 0, 0, faceCrop.width, faceCrop.height);
      const detected = model.detect(faceCrop);
      if (detected.faceLandmarks.length !== 1) return finish("unavailable");
      const face = detected.faceLandmarks[0];
      const faceNose = face[1];
      const left = face[33];
      const right = face[263];
      if (!faceNose || !left || !right) return finish("unavailable");
      const faceWidth = Math.hypot(left.x - right.x, left.y - right.y) * side;
      const distance = Math.hypot(cropLeft + faceNose.x * side - noseX, cropTop + faceNose.y * side - noseY);
      if (!Number.isFinite(faceWidth) || !Number.isFinite(distance) || faceWidth < 35 || distance > faceWidth * 0.5) {
        return finish("unavailable");
      }
      const blendshapes = detected.faceBlendshapes[0]?.categories ?? [];
      const blink = (side: "Left" | "Right") => blendshapes.find(blend => blend.categoryName === `eyeBlink${side}`)?.score;
      finish(classifyBlink(blink("Left"), blink("Right")));
    }).catch(abort);
  });
}
