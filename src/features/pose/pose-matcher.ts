import type { MatchAssessment, PoseMatchResult, PoseMeasurement, SegmentMeasurement } from "../../types/matching";
import type { ReferenceScope } from "../../types/reference";
import type { PoseData } from "../../types/pose";
import { jointAngleTolerance, matchPolicy, usableBodyJoint, type bodyJointVisibility, validProjectedSegment } from "../matching/match-policy";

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

function signedAngleDifference(a: number, b: number) {
  return ((a - b + 540) % 360) - 180;
}

type Joint = keyof typeof bodyJointVisibility;

export function projectedDirection(pose: PoseData, from: Joint, to: Joint) {
  if (!usableBodyJoint(pose.landmarks, from) || !usableBodyJoint(pose.landmarks, to)) return null;
  const a = pose.landmarks[from];
  const b = pose.landmarks[to];
  const x = (b.x - a.x) * pose.frame.width;
  const y = (b.y - a.y) * pose.frame.height;
  const length = Math.hypot(x, y);
  if (!validProjectedSegment(length, Math.min(pose.frame.width, pose.frame.height))) return null;
  return { degrees: Math.atan2(y, x) * 180 / Math.PI, unit: { x: x / length, y: y / length } };
}

function jointAngle(pose: PoseData, a: Joint, b: Joint, c: Joint) {
  const first = projectedDirection(pose, b, a);
  const second = projectedDirection(pose, b, c);
  return first === null || second === null ? null : signedAngleDifference(second.degrees, first.degrees);
}

export function readPoseComparison(reference: PoseData, current: PoseData, scope?: ReferenceScope, missing: readonly number[] = []) {
  const jointErrors: Record<string, number> = {};
  const segmentErrors: Record<string, number> = {};
  const joints: Record<string, PoseMeasurement> = {};
  const segments: Record<string, SegmentMeasurement> = {};
  const confidence = (...indices: Joint[]) => Math.min(...indices.flatMap(index =>
    [reference.landmarks[index], current.landmarks[index]].flatMap(point =>
      [point.visibility ?? 0, point.presence ?? 1])));
  let matched = true;
  let complete = !missing.length;

  for (const [name, a, b, c] of poseAngles) {
    if (scope && !scope.angles.includes(name)) continue;
    if ([a, b, c].some(index => missing.includes(index))) continue;
    const target = jointAngle(reference, a, b, c);
    const actual = jointAngle(current, a, b, c);
    if (target === null || actual === null) {
      complete = false;
      continue;
    }
    const deltaDegrees = Math.abs(target) - Math.abs(actual);
    jointErrors[name] = Math.abs(deltaDegrees);
    joints[name] = {
      targetDegrees: Math.abs(target), currentDegrees: Math.abs(actual), deltaDegrees,
      confidence: confidence(a, b, c), currentSweepDegrees: actual,
    };
    const tolerance = jointAngleTolerance(name);
    if (jointErrors[name] > tolerance) matched = false;
  }

  for (const [name, a, b] of poseSegments) {
    if (scope && !scope.segments.includes(name)) continue;
    if (missing.includes(a) || missing.includes(b)) continue;
    const target = projectedDirection(reference, a, b);
    const actual = projectedDirection(current, a, b);
    if (target === null || actual === null) {
      complete = false;
      continue;
    }
    const deltaDegrees = signedAngleDifference(target.degrees, actual.degrees);
    segmentErrors[name] = Math.abs(deltaDegrees);
    segments[name] = {
      targetDegrees: target.degrees, currentDegrees: actual.degrees, deltaDegrees,
      targetDirection: target.unit, currentDirection: actual.unit, confidence: confidence(a, b),
    };
    if (segmentErrors[name] > matchPolicy.segmentDegrees) matched = false;
  }
  const result: PoseMatchResult = { matched: complete && matched, jointErrors, segmentErrors, measurements: { joints, segments } };
  const assessment: MatchAssessment<PoseMatchResult> = complete && Object.keys(jointErrors).length
    ? { status: "available", result } : { status: "unavailable" };
  return { assessment, parts: result };
}

export function matchPose(reference: PoseData, current: PoseData, scope?: ReferenceScope): MatchAssessment<PoseMatchResult> {
  return readPoseComparison(reference, current, scope).assessment;
}
