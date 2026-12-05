import type { FaceBlendshape, FaceEyeState, FaceSample } from "../../types/face";
import type { CompositionData, FaceDirection, Landmark, PoseData } from "../../types/pose";
import { inFrame, usableLandmark } from "../matching/match-policy";
import { normalizeFaceLandmarks } from "../../lib/mediapipe/face-region.mjs";
import { faceSubject } from "./face-direction";

// Initial pixel thresholds preserve the minimum geometry used by the cropped estimator.
export const faceAnalysisPolicy = {
  minFrameSize: 64,
  minEyeSpanPx: 18,
  minFaceWidthPx: 28,
  minFaceHeightPx: 32,
  minEyeStateSpanPx: 35,
  minEyeCornerRatio: 0.12,
  maxObservableYawProxy: 0.50,
  minPitchAnchorFraction: 0.10,
  openBlinkMax: 0.35,
  closedBlinkMin: 0.66,
} as const;

const contourIndices = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377,
  152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
] as const;

function inView(point: Landmark | undefined): point is Landmark {
  return usableLandmark(point, 0.5) && inFrame(point, 0.005);
}

function targetPoint(point: Landmark): Landmark {
  return { x: point.x, y: point.y };
}

function faceComposition(landmarks: readonly Landmark[], frame: PoseData["frame"]): CompositionData | undefined {
  const contour = contourIndices.map(index => landmarks[index]).filter(point =>
    usableLandmark(point, 0.5) && point.x >= -0.25 && point.x <= 1.25 && point.y >= -0.25 && point.y <= 1.25);
  if (contour.length < 4) return;
  const left = Math.max(0, Math.min(...contour.map(point => point.x)));
  const right = Math.min(1, Math.max(...contour.map(point => point.x)));
  const top = Math.max(0, Math.min(...contour.map(point => point.y)));
  const bottom = Math.min(1, Math.max(...contour.map(point => point.y)));
  const width = right - left;
  const height = bottom - top;
  if (width * frame.width < faceAnalysisPolicy.minFaceWidthPx ||
      height * frame.height < faceAnalysisPolicy.minFaceHeightPx) return;
  return {
    centerX: (left + right) / 2, centerY: (top + bottom) / 2, width, height,
    bounds: { left, right, top, bottom },
    margins: { left, top, right: 1 - right, bottom: 1 - bottom },
  };
}

function blinkState(score: number | undefined) {
  if (score === undefined || !Number.isFinite(score) || score < 0 || score > 1) return;
  if (score <= faceAnalysisPolicy.openBlinkMax) return "open";
  if (score >= faceAnalysisPolicy.closedBlinkMin) return "closed";
}

export function readFaceEyes(blendshapes: readonly FaceBlendshape[]): FaceEyeState {
  const left = blinkState(blendshapes.find(shape => shape.categoryName === "eyeBlinkLeft")?.score);
  const right = blinkState(blendshapes.find(shape => shape.categoryName === "eyeBlinkRight")?.score);
  if (!left || !right) return "unknown";
  return left === right ? left : "wink";
}

export function readFaceSample(
  rawLandmarks: readonly Landmark[],
  blendshapes: readonly FaceBlendshape[],
  frame: PoseData["frame"],
): FaceSample | undefined {
  const landmarks = normalizeFaceLandmarks(rawLandmarks);
  const { width, height } = frame;
  if (!Number.isFinite(width) || !Number.isFinite(height) || Math.min(width, height) < faceAnalysisPolicy.minFrameSize) return;

  const [leftEye, rightEye, nose, leftCheek, rightCheek, forehead, chin] =
    [33, 263, 1, 234, 454, 10, 152].map(index => landmarks[index]);
  if (!inView(leftEye) || !inView(rightEye)) return;

  // Convert to pixels before rotating the coordinate axes to account for non-square frames.
  const dx = (rightEye.x - leftEye.x) * width;
  const dy = (rightEye.y - leftEye.y) * height;
  const span = Math.hypot(dx, dy);
  if (span < faceAnalysisPolicy.minEyeSpanPx) return;
  const composition = faceComposition(landmarks, frame);
  if (!composition) return;

  const acrossX = dx / span;
  const acrossY = dy / span;
  const across = (a: Landmark, b: Landmark) =>
    (a.x - b.x) * width * acrossX + (a.y - b.y) * height * acrossY;
  const down = (a: Landmark, b: Landmark) =>
    -(a.x - b.x) * width * acrossY + (a.y - b.y) * height * acrossX;
  let yawProxy: number | undefined;
  let pitchProxy: number | undefined;
  if (inView(nose) && inView(leftCheek) && inView(rightCheek)) {
    const faceWidth = across(rightCheek, leftCheek);
    const offset = (across(nose, leftCheek) + across(nose, rightCheek)) / (2 * faceWidth);
    // A nose beyond the visible cheek span provides no stable frontal-width denominator.
    if (faceWidth >= faceAnalysisPolicy.minFaceWidthPx &&
        Math.abs(offset) <= faceAnalysisPolicy.maxObservableYawProxy) yawProxy = offset;
  }
  if (inView(nose) && inView(forehead) && inView(chin)) {
    const faceHeight = down(chin, forehead);
    const anchorMargin = faceHeight * faceAnalysisPolicy.minPitchAnchorFraction;
    const eyesFromTop = (down(leftEye, forehead) + down(rightEye, forehead)) / 2;
    const noseFromTop = down(nose, forehead);
    if (faceHeight >= faceAnalysisPolicy.minFaceHeightPx &&
        [eyesFromTop, noseFromTop].every(value => value >= anchorMargin && value <= faceHeight - anchorMargin)) {
      pitchProxy = (down(nose, leftEye) + down(nose, rightEye)) / (2 * faceHeight);
    }
  }

  const direction: Partial<FaceDirection> = {
    rollDegrees: Math.atan2(dy, dx) * 180 / Math.PI,
    ...(yawProxy === undefined ? {} : { yawProxy }),
    ...(pitchProxy === undefined ? {} : { pitchProxy }),
  };
  const leftInner = landmarks[133];
  const rightInner = landmarks[362];
  const eyeMargin = span * faceAnalysisPolicy.minEyeCornerRatio;
  const eyes = span >= faceAnalysisPolicy.minEyeStateSpanPx && inView(leftInner) && inView(rightInner) &&
    across(leftInner, leftEye) >= eyeMargin && across(rightEye, rightInner) >= eyeMargin &&
    across(rightInner, leftInner) >= eyeMargin ? readFaceEyes(blendshapes) : "unknown";
  return {
    direction, composition, eyes, frame, eyeSpan: span / Math.hypot(width, height),
    eyeLine: [targetPoint(leftEye), targetPoint(rightEye)],
    nose: inView(nose) ? targetPoint(nose) : undefined,
    directionAnchors: {
      yawProxy: yawProxy === undefined ? undefined : [nose, leftCheek, rightCheek].map(targetPoint),
      pitchProxy: pitchProxy === undefined ? undefined : [nose, forehead, chin].map(targetPoint),
    },
    eyeStateAnchors: eyes === "unknown" ? undefined : [landmarks[133], landmarks[362]].map(targetPoint),
  };
}

export function faceMatchesBody(face: FaceSample, pose: PoseData) {
  const subject = faceSubject(pose);
  if (!subject || face.frame.width !== subject.width || face.frame.height !== subject.height) return false;
  const { width, height } = face.frame;
  const span = face.eyeSpan * Math.hypot(width, height);
  if (span < subject.eyeGap * 0.65 || span > subject.eyeGap * 2.5) return false;
  const [left, right] = face.eyeLine;
  const eyeX = (left.x + right.x) * width / 2;
  const eyeY = (left.y + right.y) * height / 2;
  const faceWidth = face.composition.width * width;
  if (Math.hypot(eyeX - subject.eyeX, eyeY - subject.eyeY) > faceWidth * 0.25) return false;
  return !face.nose || Math.hypot(face.nose.x * width - subject.x, face.nose.y * height - subject.y) <= faceWidth * 0.35;
}

export { faceDetectionCrop, mapCroppedFaceLandmarks } from "../../lib/mediapipe/face-region.mjs";

/** Weak pose detections do not supply face measurements. A reliable displaced nose is still evidence of another subject. */
export function faceBodyAssociation(face: FaceSample, pose?: PoseData): "matched" | "different" | "unconfirmed" {
  if (!pose || face.frame.width !== pose.frame.width || face.frame.height !== pose.frame.height) return "unconfirmed";
  if (faceSubject(pose)) return faceMatchesBody(face, pose) ? "matched" : "different";
  const nose = pose.landmarks[0];
  if (!face.nose || !inFrame(nose) || !usableLandmark(nose, 0.65)) return "unconfirmed";
  const { width, height } = pose.frame;
  const distance = Math.hypot((nose.x - face.nose.x) * width, (nose.y - face.nose.y) * height);
  const { width: faceWidth, height: faceHeight } = face.composition;
  return distance > Math.hypot(faceWidth * width, faceHeight * height) * 0.5 ? "different" : "unconfirmed";
}
