import type { Landmark, PoseData } from "../../types/pose";
import type { Body3DDiagnostics, RelativeDepthComparison, SpatialAngleComparison } from "../../types/capture-diagnostics";
import type { ReferenceScope } from "../../types/reference";
import type { MatchStatus } from "../../types/matching";
import { inFrame, matchPolicy, usableLandmark } from "../matching/match-policy";

import { poseAngles, poseSegments } from "./pose-matcher";

type Vec3 = readonly [number, number, number];
interface BodyAxes { x: Vec3; y: Vec3; z: Vec3 }

const depthParts = [
  ["leftElbow", 13, 11], ["rightElbow", 14, 12], ["leftWrist", 15, 13], ["rightWrist", 16, 14],
  ["leftKnee", 25, 23], ["rightKnee", 26, 24], ["leftAnkle", 27, 25], ["rightAnkle", 28, 26],
] as const;

export function worldJoint(pose: PoseData, index: number): Vec3 | undefined {
  const image = pose.landmarks[index];
  const world: Landmark | undefined = pose.worldLandmarks?.[index];
  if (!inFrame(image) || !usableLandmark(image, 0.45) || !usableLandmark(world, 0.45) ||
    world.z === undefined || !Number.isFinite(world.z)) return;
  return [world.x, world.y, world.z];
}

const subtract = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const midpoint = (a: Vec3, b: Vec3): Vec3 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
];

function unit(a: Vec3): Vec3 | undefined {
  const length = Math.hypot(...a);
  if (!Number.isFinite(length) || length < 0.01) return;
  return [a[0] / length, a[1] / length, a[2] / length];
}

function torsoGeometry(pose: PoseData) {
  const leftShoulder = worldJoint(pose, 11);
  const rightShoulder = worldJoint(pose, 12);
  const leftHip = worldJoint(pose, 23);
  const rightHip = worldJoint(pose, 24);
  if (!leftShoulder || !rightShoulder || !leftHip || !rightHip) return;
  const center = midpoint(leftHip, rightHip);
  const vertical = subtract(midpoint(leftShoulder, rightShoulder), center);
  const lateral = subtract(leftShoulder, rightShoulder);
  const length = Math.hypot(...vertical);
  if (length < 0.08 || Math.hypot(...lateral) < 0.08) return;
  return { center, vertical, lateral, length };
}

function bodyAxes(torso?: ReturnType<typeof torsoGeometry>): BodyAxes | undefined {
  if (!torso) return;
  const x = unit(torso.lateral);
  const up = unit(torso.vertical);
  if (!x || !up || Math.abs(dot(x, up)) > 0.95) return;
  const z = unit(cross(x, up));
  const y = z && unit(cross(z, x));
  return y && z ? { x, y, z } : undefined;
}

function limbDirection(pose: PoseData, axes: BodyAxes, start: number, end: number): Vec3 | undefined {
  const a = worldJoint(pose, start);
  const b = worldJoint(pose, end);
  const direction = a && b && unit(subtract(b, a));
  return direction && [dot(direction, axes.x), dot(direction, axes.y), dot(direction, axes.z)];
}

function degreesBetween(a: Vec3, b: Vec3) {
  return Math.atan2(Math.hypot(...cross(a, b)), dot(a, b)) * 180 / Math.PI;
}

function spatialJoint(pose: PoseData, start: number, joint: number, end: number) {
  const a = worldJoint(pose, start);
  const b = worldJoint(pose, joint);
  const c = worldJoint(pose, end);
  const first = a && b && unit(subtract(a, b));
  const second = c && b && unit(subtract(c, b));
  return first && second ? degreesBetween(first, second) : undefined;
}

function spatialFeatures(pose: PoseData, indices?: readonly number[], scope?: ReferenceScope) {
  const angles: Record<string, number> = {};
  const directions: Record<string, Vec3> = {};
  const depth: Record<string, { z: number; segmentZ?: number; confidence: number }> = {};
  const included = (...joints: number[]) => !indices || joints.every(index => indices.includes(index));
  for (const [part, a, b, c] of poseAngles) {
    if (!included(a, b, c) || (scope && !scope.angles.includes(part))) continue;
    const angle = spatialJoint(pose, a, b, c);
    if (angle !== undefined) angles[part] = angle;
  }

  const torso = included(11, 12, 23, 24) ? torsoGeometry(pose) : undefined;
  const axes = bodyAxes(torso);
  if (axes && torso) {
    for (const [part, start, end] of poseSegments) {
      if (!included(start, end) || (scope && !scope.segments.includes(part))) continue;
      const direction = limbDirection(pose, axes, start, end);
      if (direction) directions[part] = direction;
    }
    for (const [part, index, parent] of depthParts) {
      if (!included(index)) continue;
      const endpoint = worldJoint(pose, index);
      if (!endpoint) continue;
      const origin = included(parent) ? worldJoint(pose, parent) : undefined;
      const confidence = Math.min(...[11, 12, 23, 24, index, ...(origin ? [parent] : [])].flatMap(i => {
        const image = pose.landmarks[i];
        const world = pose.worldLandmarks?.[i];
        return [image.visibility ?? 0, image.presence ?? 1, world?.visibility ?? image.visibility ?? 0, world?.presence ?? 1];
      }));
      depth[part] = {
        z: (endpoint[2] - torso.center[2]) / torso.length,
        segmentZ: origin ? (endpoint[2] - origin[2]) / torso.length : undefined,
        confidence,
      };
    }
  }
  return { angles, directions, depth };
}

const targetFeatures = new WeakMap<PoseData, WeakMap<object, ReturnType<typeof spatialFeatures>>>();
const wholePose = {};

function readTarget(reference: PoseData, key: object, indices?: readonly number[], scope?: ReferenceScope) {
  let scopes = targetFeatures.get(reference);
  if (!scopes) {
    scopes = new WeakMap();
    targetFeatures.set(reference, scopes);
  }
  let target = scopes.get(key);
  if (!target) {
    target = spatialFeatures(reference, indices, scope);
    scopes.set(key, target);
  }
  return target;
}

function compareSpatial(reference: PoseData, current: PoseData | undefined, indices?: readonly number[], scope?: ReferenceScope): Body3DDiagnostics {
  const segments: Record<string, SpatialAngleComparison> = {};
  const joints: Record<string, SpatialAngleComparison> = {};
  const cameraDepth: Record<string, RelativeDepthComparison> = {};
  let largestDifference: Body3DDiagnostics["largestDifference"];
  const add = (kind: "joint" | "segment", part: string, errorDegrees: number, toleranceDegrees: number, targetDegrees?: number, currentDegrees?: number) => {
    const ratio = Math.abs(errorDegrees) / toleranceDegrees;
    if (!largestDifference || ratio > largestDifference.ratio) largestDifference = { kind, part, ratio };
    const destination = kind === "joint" ? joints : segments;
    destination[part] = { targetDegrees, currentDegrees, errorDegrees, toleranceDegrees, status: ratio <= 1 ? "matched" : "not-matched" };
  };
  if (current) {
    const target = readTarget(reference, scope ?? indices ?? wholePose, indices, scope);
    const actual = spatialFeatures(current, indices, scope);
    for (const [part, angle] of Object.entries(target.angles)) {
      const value = actual.angles[part];
      if (value !== undefined) add("joint", part, angle - value, matchPolicy.depthJointDegrees, angle, value);
    }
    for (const [part, direction] of Object.entries(target.directions)) {
      const value = actual.directions[part];
      if (value) add("segment", part, degreesBetween(direction, value), matchPolicy.depthSegmentDegrees);
    }
    for (const [part, depth] of Object.entries(target.depth)) {
      const value = actual.depth[part];
      if (!value) continue;
      cameraDepth[part] = {
        target: depth.z, current: value.z, error: depth.z - value.z,
        segmentError: depth.segmentZ === undefined || value.segmentZ === undefined ? undefined : depth.segmentZ - value.segmentZ,
        confidence: Math.min(depth.confidence, value.confidence),
      };
    }
  }
  const status = largestDifference ? largestDifference.ratio <= 1 ? "matched" : "not-matched" : "unavailable";
  return { status, scope: scope?.kind, segments, joints, cameraDepth, evidence: "monocular-world-landmarks", largestDifference };
}

export function analyzeBody3D(reference: PoseData, current: PoseData | undefined, scope?: ReferenceScope): Body3DDiagnostics {
  return compareSpatial(reference, current, scope?.joints, scope);
}

export function compareBodyLocal3D(reference: PoseData, current: PoseData, indices?: readonly number[]): MatchStatus {
  const segments = Object.values(compareSpatial(reference, current, indices).segments);
  return segments.length < 4 ? "unavailable" : segments.every(part => part.status === "matched") ? "matched" : "not-matched";
}
