import type { CaptureMode } from "../../types/capture";
import type { MatchAssessment, MatchStatus } from "../../types/matching";
import type { ReferenceScope } from "../../types/reference";
import type { Landmark } from "../../types/pose";

// Reference match tolerances. Composition uses ratios in the guide frame.
export const matchPolicy = {
  jointDegrees: 19,
  hipAdvisoryDegrees: 30,
  proximalSegmentDegrees: 18,
  distalSegmentDegrees: 25,
  depthSegmentDegrees: 24,
  torsoDirectionDegrees: 18,
  bodyLeanDegrees: 7,
  shoulderTiltDegrees: 8,
  depthJointDegrees: 18,
  headDirectionRatio: 0.20,
  headTiltDegrees: 15,
  faceYawRatio: 0.085,
  facePitchRatio: 0.10,
  faceRollDegrees: 13,
  compositionX: 0.06,
  compositionY: 0.055,
  compositionLimbSize: 0.045,
  poseNearMatchMultiplier: 1.60,
  compositionNearMatchMultiplier: 1.65,
};

/** Outer angle tolerances for automatic capture. Composition uses the same limits in both tiers. */
export const captureMatchTolerance = {
  jointDegrees: 20,
  proximalSegmentDegrees: 21,
  distalSegmentDegrees: 29,
  faceYawRatio: 0.095,
  facePitchRatio: 0.11,
  faceRollDegrees: 15,
} as const;

export function withinAngleTolerance(error: number, tolerance: number) {
  // Preserve inclusive limits after floating-point landmark geometry.
  return Math.abs(error) <= tolerance + 1e-9;
}

export function isAdvisoryJointAngle(part: string) {
  return part.endsWith("Hip");
}

export function jointAngleTolerance(part: string, policy: Pick<typeof matchPolicy, "jointDegrees"> = matchPolicy) {
  return isAdvisoryJointAngle(part) ? matchPolicy.hipAdvisoryDegrees : policy.jointDegrees;
}

export function segmentAngleTolerance(
  part: string, scopeKind?: ReferenceScope["kind"],
  policy: Pick<typeof matchPolicy, "distalSegmentDegrees" | "proximalSegmentDegrees"> = matchPolicy,
) {
  const distal = part.endsWith("Forearm") || part.endsWith("LowerLeg");
  return distal && scopeKind !== "single-limb" ? policy.distalSegmentDegrees : policy.proximalSegmentDegrees;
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
