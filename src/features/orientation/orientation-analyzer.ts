import type { FaceDirection, PoseData } from "../../types/pose";
import { torsoAxes, type DirectionAssessment, type TorsoAxis, type TorsoMeasurement } from "../../types/capture-diagnostics";
import type { MatchStatus } from "../../types/matching";
import type { ReferenceScope } from "../../types/reference";
import { worldJoint } from "../pose/body-local-3d-comparator";
import { inFrame, matchPolicy, usableLandmark } from "../matching/match-policy";
import { faceDirectionsMatch } from "./face-direction";

function torsoYaw(pose: PoseData) {
  const left = worldJoint(pose, 11);
  const right = worldJoint(pose, 12);
  const leftHip = worldJoint(pose, 23);
  const rightHip = worldJoint(pose, 24);
  if (!left || !right || !leftHip || !rightHip) return;
  const sx = left[0] - right[0];
  const sz = left[2] - right[2];
  const hx = leftHip[0] - rightHip[0];
  const hz = leftHip[2] - rightHip[2];
  const shoulderWidth = Math.hypot(sx, sz);
  const hipWidth = Math.hypot(hx, hz);
  if (Math.min(shoulderWidth, hipWidth) < 0.08 || (sx * hx + sz * hz) / (shoulderWidth * hipWidth) < 0.5) return;
  const x = (sx + hx) / 2;
  const z = (sz + hz) / 2;
  return Math.atan2(z, x) * 180 / Math.PI;
}

const torsoJoints = [11, 12, 23, 24] as const;
const degrees = 180 / Math.PI;

function torsoImage(pose: PoseData, axis: "lean" | "shoulderTilt") {
  const { landmarks, frame } = pose;
  const [left, right, leftHip, rightHip] = torsoJoints.map(index => landmarks[index]);
  const usable = (point: typeof left) => inFrame(point) && usableLandmark(point, 0.45);
  if (!usable(left) || !usable(right)) return;
  const minSpan = Math.max(4, Math.min(frame.width, frame.height) * 0.015);
  if (axis === "shoulderTilt") {
    const x = (left.x - right.x) * frame.width;
    const y = (left.y - right.y) * frame.height;
    if (Math.abs(x) < minSpan) return;
    return {
      angle: shortestDelta(Math.atan2(y, x) * degrees, 0, 180),
      leftOnScreenRight: Math.abs(x) / Math.hypot(x, y) >= 0.25 ? x > 0 : undefined,
    };
  }
  if (!usable(leftHip) || !usable(rightHip)) return;
  const x = (left.x + right.x - leftHip.x - rightHip.x) * frame.width / 2;
  const y = (leftHip.y + rightHip.y - left.y - right.y) * frame.height / 2;
  if (y < minSpan) return;
  return { angle: Math.atan2(x, y) * degrees };
}

function shortestDelta(target: number, current: number, period = 360) {
  const half = period / 2;
  return ((target - current + half) % period + period) % period - half;
}

function readTorso(pose: PoseData, axis: TorsoAxis) {
  if (axis !== "yaw") return torsoImage(pose, axis);
  const angle = torsoYaw(pose);
  if (angle === undefined) return;
  const side = Math.cos(angle / degrees);
  return { angle, leftOnScreenRight: Math.abs(side) >= 0.35 ? side > 0 : undefined };
}

const torsoPolicy = {
  yaw: { tolerance: matchPolicy.torsoDirectionDegrees, evidence: "world-shoulders-and-hips" },
  lean: { tolerance: matchPolicy.bodyLeanDegrees, evidence: "image-torso-axis" },
  shoulderTilt: { tolerance: matchPolicy.shoulderTiltDegrees, evidence: "image-shoulders" },
} as const;

const targetTorso = new WeakMap<PoseData, Map<ReferenceScope | undefined, ReturnType<typeof measureTargetTorso>>>();

function measureTargetTorso(reference: PoseData, scope?: ReferenceScope) {
  return torsoAxes.map(axis => {
    const indices = axis === "shoulderTilt" ? torsoJoints.slice(0, 2) : torsoJoints;
    const enabled = scope?.kind !== "single-limb" && (!scope || indices.every(index => scope.joints.includes(index)));
    return enabled ? readTorso(reference, axis) : undefined;
  });
}

export function compareTorso(reference: PoseData, current?: PoseData, scope?: ReferenceScope) {
  let targets = targetTorso.get(reference);
  if (!targets) {
    targets = new Map();
    targetTorso.set(reference, targets);
  }
  let target = targets.get(scope);
  if (!target) {
    target = measureTargetTorso(reference, scope);
    targets.set(scope, target);
  }
  return Object.fromEntries(torsoAxes.map((axis, index): [TorsoAxis, TorsoMeasurement] => {
    const policy = torsoPolicy[axis];
    const expected = target[index]?.angle;
    if (expected === undefined) return [axis, { ...policy, status: "excluded" }];
    const actual = current && readTorso(current, axis);
    if (!actual) return [axis, { ...policy, target: expected, status: "unavailable" }];
    const error = shortestDelta(expected, actual.angle, axis === "shoulderTilt" ? 180 : 360);
    return [axis, {
      ...policy, target: expected, current: actual.angle, error,
      leftOnScreenRight: actual.leftOnScreenRight,
      status: Math.abs(error) <= policy.tolerance ? "matched" : "not-matched",
    }];
  })) as Record<TorsoAxis, TorsoMeasurement>;
}

function head(pose: PoseData) {
  const { landmarks, frame } = pose;
  const nose = landmarks[0];
  const left = landmarks[7];
  const right = landmarks[8];
  if (![nose, left, right].every(point => inFrame(point)) || !usableLandmark(nose, 0.60) || !usableLandmark(left, 0.60) || !usableLandmark(right, 0.60)) return;
  const dx = (left.x - right.x) * frame.width;
  const dy = (left.y - right.y) * frame.height;
  const width = Math.hypot(dx, dy);
  if (!Number.isFinite(width) || width < 24) return;
  const noseX = (nose.x - (left.x + right.x) / 2) * frame.width;
  const noseY = (nose.y - (left.y + right.y) / 2) * frame.height;
  return {
    yawProxy: (noseX * dx + noseY * dy) / (width * width),
    tilt: Math.atan2(dy, dx) * 180 / Math.PI,
    screenAxisX: dx / width,
  };
}

/** Pose ears/nose only support a guarded horizontal cue, never Pitch. */
export function poseHeadYawCorrection(reference: PoseData, current: PoseData, mirror: boolean) {
  const target = head(reference);
  const actual = head(current);
  if (!target || !actual || Math.min(Math.abs(target.screenAxisX), Math.abs(actual.screenAxisX)) < 0.7 ||
      Math.sign(target.screenAxisX) !== Math.sign(actual.screenAxisX)) return;
  const difference = target.yawProxy - actual.yawProxy;
  if (Math.abs(difference) <= matchPolicy.headDirectionRatio) return;
  return difference * actual.screenAxisX * (mirror ? -1 : 1) > 0 ? "right" : "left";
}

function angleDelta(left: number, right: number) {
  return Math.abs(shortestDelta(left, right));
}

export function compareOrientation(
  reference: PoseData,
  current?: PoseData,
  faces?: { reference?: FaceDirection; current?: FaceDirection },
  scope?: ReferenceScope,
): DirectionAssessment {
  const measurements = compareTorso(reference, current, scope);
  const statuses = Object.values(measurements).map(axis => axis.status);
  const torso: MatchStatus = statuses.includes("not-matched") ? "not-matched" :
    statuses.includes("matched") ? "matched" : "unavailable";
  const result = { torso, torsoAxes: measurements };
  if (!current || scope?.kind === "single-limb") return { ...result, head: "unavailable" };
  if (faces?.reference && faces.current) {
    const matched = faceDirectionsMatch(faces.reference, faces.current);
    return { ...result, head: matched ? "matched" : "not-matched" };
  }
  const expectedHead = head(reference);
  const actualHead = head(current);
  const headMatch: MatchStatus = !expectedHead || !actualHead ? "unavailable" :
    Math.abs(expectedHead.yawProxy - actualHead.yawProxy) <= matchPolicy.headDirectionRatio &&
    angleDelta(expectedHead.tilt, actualHead.tilt) <= matchPolicy.headTiltDegrees ? "matched" : "not-matched";
  return { ...result, head: headMatch };
}


export function headPitchCorrection(reference?: FaceDirection, current?: FaceDirection): "chin-up" | "chin-down" | undefined {
  if (!reference || !current) return;
  const pitch = reference.pitchProxy - current.pitchProxy;
  const yaw = Math.abs(reference.yawProxy - current.yawProxy);
  const roll = angleDelta(reference.rollDegrees, current.rollDegrees);
  // Tilt and side turn change the 2D pitch proxy. Coach pitch only when they agree.
  if (![pitch, yaw, roll].every(Number.isFinite) || yaw > matchPolicy.faceYawRatio || roll > matchPolicy.faceRollDegrees ||
    Math.abs(pitch) <= matchPolicy.facePitchRatio) return;
  return pitch > 0 ? "chin-down" : "chin-up";
}
