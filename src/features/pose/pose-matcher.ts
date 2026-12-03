import type { MatchAssessment, PoseMatchResult } from "../../types/matching";
import type { ReferenceScope } from "../../types/reference";
import type { PoseData } from "../../types/pose";
import { jointAngleTolerance, matchPolicy, usableBodyJoint, type bodyJointVisibility } from "../matching/match-policy";

export const poseAngles = [
  ["leftElbow", 11, 13, 15], ["rightElbow", 12, 14, 16],
  ["leftHip", 11, 23, 25], ["rightHip", 12, 24, 26],
  ["leftKnee", 23, 25, 27], ["rightKnee", 24, 26, 28],
] as const;
export const poseSegments = [
  ["leftUpperArm", 11, 13], ["leftForearm", 13, 15],
  ["rightUpperArm", 12, 14], ["rightForearm", 14, 16],
  ["leftThigh", 23, 25], ["leftLowerLeg", 25, 27],
  ["rightThigh", 24, 26], ["rightLowerLeg", 26, 28],
] as const;

function angleDifference(a: number, b: number) {
  return Math.abs(((a - b + 540) % 360) - 180);
}

type Joint = keyof typeof bodyJointVisibility;

function direction(pose: PoseData, from: Joint, to: Joint) {
  if (!usableBodyJoint(pose.landmarks, from) || !usableBodyJoint(pose.landmarks, to)) return null;
  const a = pose.landmarks[from];
  const b = pose.landmarks[to];
  const x = (b.x - a.x) * pose.frame.width;
  const y = (b.y - a.y) * pose.frame.height;
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.hypot(x, y) < 0.01) return null;
  return Math.atan2(y, x) * 180 / Math.PI;
}

function jointAngle(pose: PoseData, a: Joint, b: Joint, c: Joint) {
  const first = direction(pose, b, a);
  const second = direction(pose, b, c);
  return first === null || second === null ? null : angleDifference(first, second);
}

export function matchPose(reference: PoseData, current: PoseData, scope?: ReferenceScope): MatchAssessment<PoseMatchResult> {
  const jointErrors: Record<string, number> = {};
  const segmentErrors: Record<string, number> = {};
  let matched = true;

  for (const [name, a, b, c] of poseAngles) {
    if (scope && !scope.angles.includes(name)) continue;
    const target = jointAngle(reference, a, b, c);
    const actual = jointAngle(current, a, b, c);
    if (target === null || actual === null) return { status: "unavailable" };
    jointErrors[name] = Math.abs(actual - target);
    const tolerance = jointAngleTolerance(name);
    if (jointErrors[name] > tolerance) matched = false;
  }

  for (const [name, a, b] of poseSegments) {
    if (scope && !scope.segments.includes(name)) continue;
    const target = direction(reference, a, b);
    const actual = direction(current, a, b);
    if (target === null || actual === null) return { status: "unavailable" };
    segmentErrors[name] = angleDifference(actual, target);
    if (segmentErrors[name] > matchPolicy.segmentDegrees) matched = false;
  }
  if (!Object.keys(jointErrors).length) return { status: "unavailable" };
  return { status: "available", result: { matched, jointErrors, segmentErrors } };
}
