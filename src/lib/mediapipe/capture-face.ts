import type { FaceLandmarkerResult } from "@mediapipe/tasks-vision";
import type { EyeStatus } from "../../types/capture-diagnostics";
import type { FaceDirection, PoseData } from "../../types/pose";
import { faceSubject, readFaceDirection } from "../../features/orientation/face-direction";
import { normalizeFaceLandmarks } from "./face-region.mjs";
import { faceAnalysisPolicy } from "../../features/orientation/face-analysis";
import { getImageFaceLandmarker } from "./face-landmarker";

const faceWaitMs = 1800;

export function classifyBlink(left: number | undefined, right: number | undefined): EyeStatus {
  if (left === undefined || right === undefined || !Number.isFinite(left) || !Number.isFinite(right) ||
      left < 0 || right < 0 || left > 1 || right > 1) return "unavailable";
  if (Math.min(left, right) >= faceAnalysisPolicy.closedBlinkMin) return "closed";
  return Math.max(left, right) <= faceAnalysisPolicy.openBlinkMax ? "open" : "unavailable";
}

interface CaptureFace {
  readonly direction?: FaceDirection;
  readonly eyes: EyeStatus;
}

const unavailableFace = { eyes: "unavailable" } as const;

function readEyes(
  detected: FaceLandmarkerResult,
  crop: { x: number; y: number; size: number },
  subject: NonNullable<ReturnType<typeof faceSubject>>,
): EyeStatus {
  const face = detected.faceLandmarks[0];
  const [nose, left, right] = [face[1], face[33], face[263]];
  if (subject.eyeGap < 20 || !nose || !left || !right) return "unavailable";
  const eyeWidth = Math.hypot(left.x - right.x, left.y - right.y) * crop.size;
  const distance = Math.hypot(crop.x + nose.x * crop.size - subject.x, crop.y + nose.y * crop.size - subject.y);
  if (!Number.isFinite(eyeWidth) || !Number.isFinite(distance) || eyeWidth < 35 || distance > eyeWidth * 0.5) {
    return "unavailable";
  }
  const blendshapes = detected.faceBlendshapes[0]?.categories ?? [];
  const blink = (side: "Left" | "Right") => blendshapes.find(blend => blend.categoryName === `eyeBlink${side}`)?.score;
  return classifyBlink(blink("Left"), blink("Right"));
}

export function estimateCaptureFace(
  frame: HTMLCanvasElement,
  pose: PoseData | undefined,
  measureDirection: boolean,
  signal: AbortSignal,
): Promise<CaptureFace> {
  const subject = pose && faceSubject(pose);
  if (signal.aborted || !subject || (!measureDirection && subject.eyeGap < 20)) {
    return Promise.resolve(unavailableFace);
  }
  const side = Math.min(frame.width, frame.height, Math.max(110, 5 * subject.eyeGap));
  const crop = {
    x: Math.max(0, Math.min(frame.width - side, subject.x - side / 2)),
    y: Math.max(0, Math.min(frame.height - side, subject.y - side * 0.55)),
    size: side,
  };

  return new Promise(resolve => {
    let finished = false;
    function finish(assessment: CaptureFace) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      resolve(assessment);
    }
    const abort = () => finish(unavailableFace);
    const timer = setTimeout(abort, faceWaitMs);
    signal.addEventListener("abort", abort, { once: true });

    void getImageFaceLandmarker().then(model => {
      if (finished) return;
      const faceCrop = document.createElement("canvas");
      faceCrop.width = faceCrop.height = Math.min(256, Math.round(side));
      const context = faceCrop.getContext("2d");
      if (!context) return abort();
      context.drawImage(frame, crop.x, crop.y, side, side, 0, 0, faceCrop.width, faceCrop.height);
      const detected = model.detect(faceCrop);
      if (detected.faceLandmarks.length !== 1) return abort();
      finish({
        eyes: readEyes(detected, crop, subject),
        direction: measureDirection ? readFaceDirection(normalizeFaceLandmarks(detected.faceLandmarks[0]), crop, subject) : undefined,
      });
    }).catch(abort);
  });
}
