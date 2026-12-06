import type { CompositionData, Landmark, PoseData } from "../../types/pose";
import type { CompositionMatchResult, MatchAssessment } from "../../types/matching";
import { inFrame, matchPolicy, usableBodyJoint, usableLandmark } from "../matching/match-policy";

export const guideFrame = { width: 300, height: 400 } as const;
const bodyJoints = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28] as const;
const headAndFeet = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 29, 30, 31, 32] as const;

export function hasClippedHeadOrFeet(landmarks: readonly Landmark[]) {
  return headAndFeet.some(index => {
    const point = landmarks[index];
    return usableLandmark(point, 0.5) && (point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1);
  });
}

export function projectLandmarks(pose: PoseData, fit: "contain" | "cover"): Landmark[] {
  const { width, height } = pose.frame;
  const scale = (fit === "contain" ? Math.min : Math.max)(
    guideFrame.width / width, guideFrame.height / height,
  );
  const widthRatio = width * scale / guideFrame.width;
  const heightRatio = height * scale / guideFrame.height;
  return pose.landmarks.map(point => point && {
    ...point,
    x: (point.x - 0.5) * widthRatio + 0.5,
    y: (point.y - 0.5) * heightRatio + 0.5,
  });
}

export function subjectComposition(landmarks: readonly Landmark[], anchors?: readonly number[], allowFlat = false): CompositionData | undefined {
  if (!anchors && !bodyJoints.every(index => {
    const point = landmarks[index];
    return usableBodyJoint(landmarks, index) && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1;
  })) return;

  if (anchors && (!anchors.length || !anchors.every(index =>
    inFrame(landmarks[index]) && usableLandmark(landmarks[index], 0.25)))) return;
  const visible = anchors ? anchors.map(index => landmarks[index]) : landmarks.filter(point => usableLandmark(point, 0.25));
  const left = Math.max(0, Math.min(...visible.map(point => point.x)));
  const right = Math.min(1, Math.max(...visible.map(point => point.x)));
  const top = Math.max(0, Math.min(...visible.map(point => point.y)));
  const bottom = Math.min(1, Math.max(...visible.map(point => point.y)));
  if (allowFlat ? right === left && bottom === top : right <= left || bottom <= top) return;
  return {
    centerX: (left + right) / 2, centerY: (top + bottom) / 2,
    width: right - left, height: bottom - top,
    bounds: { left, right, top, bottom },
    margins: { left, right: 1 - right, top, bottom: 1 - bottom },
  };
}

export function compositionErrorsWithin(
  edges: NonNullable<CompositionMatchResult["edgeErrors"]>, limbSizeDelta?: number, multiplier = 1,
) {
  const { compositionX, compositionY, compositionLimbSize } = matchPolicy;
  // Subtracting normalized coordinates can round slightly above the inclusive limit.
  const within = (error: number, tolerance: number) => Math.abs(error) <= tolerance * multiplier + Number.EPSILON;
  return within(edges.left, compositionX) && within(edges.right, compositionX) &&
    within(edges.top, compositionY) && within(edges.bottom, compositionY) &&
    (limbSizeDelta === undefined || within(limbSizeDelta, compositionLimbSize));
}

export function matchComposition(
  target?: CompositionData,
  current?: CompositionData,
  limbSizeDelta?: number,
): MatchAssessment<CompositionMatchResult> {
  if (!target || !current) return { status: "unavailable" };

  const edgeErrors = {
    left: Math.abs(current.bounds.left - target.bounds.left),
    right: Math.abs(current.bounds.right - target.bounds.right),
    top: Math.abs(current.bounds.top - target.bounds.top),
    bottom: Math.abs(current.bounds.bottom - target.bounds.bottom),
  };
  return {
    status: "available",
    result: {
      matched: compositionErrorsWithin(edgeErrors, limbSizeDelta), edgeErrors,
      positionError: Math.hypot(current.centerX - target.centerX, current.centerY - target.centerY),
      sizeError: limbSizeDelta === undefined
        ? Math.max(Math.abs(current.width - target.width), Math.abs(current.height - target.height))
        : Math.abs(limbSizeDelta),
      limbSizeDelta,
    },
  };
}


/** Retain sensor coordinates for advisory measurements, while excluding points outside the JPEG. */
export function poseInOutputFrame(pose: PoseData | undefined): PoseData | undefined {
  if (!pose) return;
  const projected = projectLandmarks(pose, "cover");
  return {
    ...pose,
    landmarks: pose.landmarks.map((point, index) =>
      inFrame(projected[index]) ? point : { ...point, visibility: 0 }),
  };
}
