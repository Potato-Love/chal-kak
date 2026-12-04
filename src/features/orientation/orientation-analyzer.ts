import type { FaceDirection, PoseData } from "../../types/pose";
import type { DirectionAssessment } from "../../types/capture-diagnostics";
import type { MatchStatus } from "../../types/matching";
import { worldJoint } from "../pose/body-local-3d-comparator";
import { inFrame, matchPolicy, usableLandmark } from "../matching/match-policy";
import { faceDirectionsMatch } from "./face-direction";

function torsoYaw(pose: PoseData) {
  const left = worldJoint(pose, 11);
  const right = worldJoint(pose, 12);
  const leftHip = worldJoint(pose, 23);
  const rightHip = worldJoint(pose, 24);
  if (!left || !right || !leftHip || !rightHip) return;
  const x = (left[0] - right[0] + leftHip[0] - rightHip[0]) / 2;
  const z = (left[2] - right[2] + leftHip[2] - rightHip[2]) / 2;
  if (Math.hypot(x, z) < 0.08) return;
  return Math.atan2(z, x) * 180 / Math.PI;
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
  };
}

function angleDelta(left: number, right: number) {
  return Math.abs(((left - right + 540) % 360) - 180);
}

export function compareOrientation(
  reference: PoseData,
  current?: PoseData,
  faces?: { reference?: FaceDirection; current?: FaceDirection },
): DirectionAssessment {
  if (!current) return { torso: "unavailable", head: "unavailable" };
  const expectedYaw = torsoYaw(reference);
  const actualYaw = torsoYaw(current);
  const torso: MatchStatus = expectedYaw === undefined || actualYaw === undefined
    ? "unavailable" : angleDelta(expectedYaw, actualYaw) <= matchPolicy.torsoDirectionDegrees ? "matched" : "not-matched";
  if (faces?.reference && faces.current) {
    const matched = faceDirectionsMatch(faces.reference, faces.current);
    return { torso, head: matched ? "matched" : "not-matched" };
  }
  const expectedHead = head(reference);
  const actualHead = head(current);
  const headMatch: MatchStatus = !expectedHead || !actualHead ? "unavailable" :
    Math.abs(expectedHead.yawProxy - actualHead.yawProxy) <= matchPolicy.headDirectionRatio &&
    angleDelta(expectedHead.tilt, actualHead.tilt) <= matchPolicy.headTiltDegrees ? "matched" : "not-matched";
  return { torso, head: headMatch };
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
