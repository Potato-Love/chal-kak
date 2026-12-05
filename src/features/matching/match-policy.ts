import type { CaptureMode } from "../../types/capture";
import type { MatchAssessment, MatchStatus } from "../../types/matching";
import type { Landmark } from "../../types/pose";

// 2D tolerances ported from the prototype. Composition uses ratios in the guide frame.
export const matchPolicy = {
  jointDegrees: 10,
  hipDegrees: 11,
  segmentDegrees: 10,
  depthSegmentDegrees: 24,
  torsoDirectionDegrees: 18,
  bodyLeanDegrees: 7,
  shoulderTiltDegrees: 8,
  depthJointDegrees: 18,
  headDirectionRatio: 0.20,
  headTiltDegrees: 15,
  faceYawRatio: 0.06,
  facePitchRatio: 0.075,
  faceRollDegrees: 8.5,
  compositionX: 0.045,
  compositionY: 0.04,
  poseNearMatchMultiplier: 1.60,
  compositionNearMatchMultiplier: 1.65,
};

export function jointAngleTolerance(part: string) {
  return part.endsWith("Hip") ? matchPolicy.hipDegrees : matchPolicy.jointDegrees;
}

export const bodyJointVisibility = {
  11: 0.45, 12: 0.45, 23: 0.45, 24: 0.45,
  13: 0.35, 14: 0.35, 25: 0.35, 26: 0.35,
  15: 0.30, 16: 0.30, 27: 0.30, 28: 0.30,
} as const;

export function usableBodyJoint(landmarks: readonly Landmark[], index: keyof typeof bodyJointVisibility) {
  return usableLandmark(landmarks[index], bodyJointVisibility[index]);
}

export function usableLandmark(point: Landmark | undefined, minVisibility = 0.35): point is Landmark {
  return !!point && Number.isFinite(point.x) && Number.isFinite(point.y) &&
    (point.visibility ?? 1) >= minVisibility && (point.presence ?? 1) >= 0.45;
}

export function assessmentStatus(assessment?: MatchAssessment<{ matched: boolean }>): MatchStatus {
  if (assessment?.status !== "available") return "unavailable";
  return assessment.result.matched ? "matched" : "not-matched";
}

export function requiredMatchStatus(
  mode: CaptureMode,
  pose: MatchStatus,
  composition: MatchStatus,
): MatchStatus {
  if (mode === "pose") return pose;
  if (pose === "unavailable" || composition === "unavailable") return "unavailable";
  return pose === "matched" && composition === "matched" ? "matched" : "not-matched";
}


export const referenceCoveragePolicy = {
  inset: 0.01,
  minSegmentPixels: 2,
  minSegmentRatio: 0.005,
  singleLimbConfidence: 0.50,
  singleLimbSegmentRatio: 0.03,
  singleLimbTotalRatio: 0.12,
  minPartialSpanRatio: 0.12,
};

export function inFrame(point: Landmark | undefined, inset = 0): point is Landmark {
  return !!point && point.x >= inset && point.x <= 1 - inset &&
    point.y >= inset && point.y <= 1 - inset;
}

export function singleLimbLandmark(point: Landmark | undefined): point is Landmark {
  const min = referenceCoveragePolicy.singleLimbConfidence;
  return usableLandmark(point, min) && (point.visibility ?? 0) >= min && (point.presence === undefined || point.presence >= min);
}

/** Shared geometric floor for registered and live projected joint and segment directions. */
export function validProjectedSegment(length: number, shortSide: number) {
  const { minSegmentPixels, minSegmentRatio } = referenceCoveragePolicy;
  return Number.isFinite(length) && shortSide > 0 && length >= Math.max(minSegmentPixels, shortSide * minSegmentRatio);
}

/** Initial advisory thresholds in torso-length units unless otherwise noted. */
export const depthGuidePolicy = {
  minConfidence: 0.65,
  minDepthDelta: 0.22,
  minSegmentDelta: 0.10,
  maxYawDeltaDegrees: 12,
  maxCurrentDrift: 0.075,
  settleMs: 650,
} as const;
