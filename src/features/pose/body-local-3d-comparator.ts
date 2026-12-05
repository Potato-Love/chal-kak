import type { Landmark, PoseData } from "../../types/pose";
import type {
  Body3DCoverage, Body3DDiagnostics, CameraUnitDirection, RelativeDepthComparison, SpatialAngleComparison,
  SpatialAngleCoverage, SpatialCoverage, SpatialSegmentComparison,
} from "../../types/capture-diagnostics";
import type { ReferenceScope } from "../../types/reference";
import type { MatchStatus } from "../../types/matching";
import { depthGuidePolicy, inFrame, matchPolicy, usableLandmark } from "../matching/match-policy";

import { poseAngles, poseSegments } from "./pose-matcher";

type Vec3 = readonly [number, number, number];
interface BodyAxes { x: Vec3; y: Vec3; z: Vec3 }

const depthParts = [
  ["leftElbow", 13, 11], ["rightElbow", 14, 12], ["leftWrist", 15, 13], ["rightWrist", 16, 14],
  ["leftKnee", 25, 23], ["rightKnee", 26, 24], ["leftAnkle", 27, 25], ["rightAnkle", 28, 26],
] as const;
const torsoJoints = [11, 12, 23, 24] as const;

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

function cameraDirection([x, y, z]: Vec3, axes: BodyAxes): CameraUnitDirection {
  // The orthonormal basis maps directions back to current camera space without translating or scaling them.
  const component = (index: 0 | 1 | 2) => x * axes.x[index] + y * axes.y[index] + z * axes.z[index];
  return { x: component(0), y: component(1), z: component(2) };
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

function landmarkConfidence(pose: PoseData, joints: readonly number[], defaultVisibility?: number) {
  let confidence = 1;
  for (const index of joints) {
    const image = pose.landmarks[index];
    const world = pose.worldLandmarks?.[index];
    const visibility = image.visibility ?? defaultVisibility ?? world?.visibility;
    if (visibility === undefined) return;
    confidence = Math.min(confidence, visibility, image.presence ?? 1, world?.visibility ?? visibility, world?.presence ?? 1);
  }
  return confidence;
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

  const torso = included(...torsoJoints) ? torsoGeometry(pose) : undefined;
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
      depth[part] = {
        z: (endpoint[2] - torso.center[2]) / torso.length,
        segmentZ: origin ? (endpoint[2] - origin[2]) / torso.length : undefined,
        confidence: landmarkConfidence(pose, origin ? [...torsoJoints, index, parent] : [...torsoJoints, index], 0) ?? 0,
      };
    }
  }
  return { angles, directions, depth, axes };
}

type TargetCoverage = Pick<SpatialCoverage, "target" | "excluded" | "targetCount" | "excludedCount">;

function targetCoverage(parts: readonly string[], features: object, inScope: (part: string) => boolean): TargetCoverage {
  const target: string[] = [];
  const excluded: Record<string, "scope" | "reference-unavailable"> = {};
  for (const part of parts) {
    if (Object.hasOwn(features, part)) target.push(part);
    else excluded[part] = inScope(part) ? "reference-unavailable" : "scope";
  }
  return {
    target: Object.freeze(target), excluded: Object.freeze(excluded),
    targetCount: target.length, excludedCount: parts.length - target.length,
  };
}

function referenceFeatures(reference: PoseData, indices?: readonly number[], scope?: ReferenceScope) {
  const features = spatialFeatures(reference, indices, scope);
  const includes = (joints: readonly number[]) => !indices || joints.every(index => indices.includes(index));
  const scopedJoints = poseAngles.filter(([part, start, joint, end]) =>
    (!scope || scope.angles.includes(part)) && includes([start, joint, end])).map(([part]) => part);
  const torsoIncluded = includes(torsoJoints);
  const scopedSegments = poseSegments.filter(([part, start, end]) =>
    torsoIncluded && (!scope || scope.segments.includes(part)) && includes([start, end])).map(([part]) => part);
  const scopedDepth = depthParts.filter(([, index]) => torsoIncluded && includes([index])).map(([part]) => part);
  return {
    ...features,
    coverage: {
      joints: targetCoverage(poseAngles.map(([part]) => part), features.angles, part => scopedJoints.some(name => name === part)),
      segments: targetCoverage(poseSegments.map(([part]) => part), features.directions, part => scopedSegments.some(name => name === part)),
      cameraDepth: targetCoverage(depthParts.map(([part]) => part), features.depth, part => scopedDepth.some(name => name === part)),
    },
  };
}

const targetFeatures = new WeakMap<PoseData, WeakMap<object, ReturnType<typeof referenceFeatures>>>();
const wholePose = {};

function readTarget(reference: PoseData, key: object, indices?: readonly number[], scope?: ReferenceScope) {
  let scopes = targetFeatures.get(reference);
  if (!scopes) {
    scopes = new WeakMap();
    targetFeatures.set(reference, scopes);
  }
  let target = scopes.get(key);
  if (!target) {
    target = referenceFeatures(reference, indices, scope);
    scopes.set(key, target);
  }
  return target;
}

function compareCoverage(target: TargetCoverage, measurements: object): SpatialCoverage {
  const compared = target.target.filter(part => Object.hasOwn(measurements, part));
  const unavailable = target.target.filter(part => !Object.hasOwn(measurements, part));
  return {
    ...target, compared, unavailable, comparedCount: compared.length, unavailableCount: unavailable.length,
    ratio: target.targetCount ? compared.length / target.targetCount : undefined,
    completeness: !target.targetCount ? "excluded" : !compared.length ? "unavailable" : unavailable.length ? "partial" : "complete",
  };
}

function angleCoverage(target: TargetCoverage, measurements: Record<string, SpatialAngleComparison>): SpatialAngleCoverage {
  const coverage = compareCoverage(target, measurements);
  let mismatchedCount = 0;
  let largestDifference: SpatialAngleCoverage["largestDifference"];
  for (const [part, measurement] of Object.entries(measurements)) {
    if (measurement.status === "not-matched") mismatchedCount++;
    const ratio = Math.abs(measurement.errorDegrees) / measurement.toleranceDegrees;
    if (!largestDifference || ratio > largestDifference.ratio) largestDifference = { part, ratio };
  }
  return {
    ...coverage, mismatchedCount, matchedCount: coverage.comparedCount - mismatchedCount, largestDifference,
    status: mismatchedCount ? "not-matched" : coverage.completeness === "complete" ? "matched" : "unavailable",
  };
}

function compareSpatial(reference: PoseData, current: PoseData | undefined, indices?: readonly number[], scope?: ReferenceScope):
  Body3DDiagnostics & { readonly coverage: Body3DCoverage } {
  const segments: Record<string, SpatialSegmentComparison> = {};
  const joints: Record<string, SpatialAngleComparison> = {};
  const cameraDepth: Record<string, RelativeDepthComparison> = {};
  let largestDifference: Body3DDiagnostics["largestDifference"];
  const target = readTarget(reference, scope ?? indices ?? wholePose, indices, scope);
  let largestDepth: Body3DCoverage["cameraDepth"]["largestDifference"];
  if (current) {
    const actual = spatialFeatures(current, indices, scope);
    const measure = (kind: "joint" | "segment", part: string, errorDegrees: number, toleranceDegrees: number,
      points: readonly number[], targetDegrees?: number, currentDegrees?: number) => {
      const ratio = Math.abs(errorDegrees) / toleranceDegrees;
      if (!largestDifference || ratio > largestDifference.ratio) largestDifference = { kind, part, ratio };
      const targetConfidence = landmarkConfidence(reference, points);
      const currentConfidence = landmarkConfidence(current, points);
      const confidence = targetConfidence !== undefined && currentConfidence !== undefined ? Math.min(targetConfidence, currentConfidence) : undefined;
      return {
        targetDegrees, currentDegrees, errorDegrees, toleranceDegrees, confidence,
        status: ratio <= 1 ? "matched" : "not-matched",
      } satisfies SpatialAngleComparison;
    };
    for (const [part, start, joint, end] of poseAngles) {
      const angle = target.angles[part];
      const value = actual.angles[part];
      if (angle !== undefined && value !== undefined) {
        joints[part] = measure("joint", part, angle - value, matchPolicy.depthJointDegrees, [start, joint, end], angle, value);
      }
    }
    for (const [part, start, end] of poseSegments) {
      const direction = target.directions[part];
      const value = actual.directions[part];
      if (!direction || !value || !actual.axes) continue;
      const comparison = measure("segment", part, degreesBetween(direction, value), matchPolicy.depthSegmentDegrees, [...torsoJoints, start, end]);
      segments[part] = comparison.status === "not-matched" && (comparison.confidence ?? 0) >= depthGuidePolicy.minConfidence ? {
        ...comparison, cameraDirections: { target: cameraDirection(direction, actual.axes), current: cameraDirection(value, actual.axes) },
      } : comparison;
    }
    for (const [part, depth] of Object.entries(target.depth)) {
      const value = actual.depth[part];
      if (!value) continue;
      const error = depth.z - value.z;
      cameraDepth[part] = {
        target: depth.z, current: value.z, error,
        segmentError: depth.segmentZ === undefined || value.segmentZ === undefined ? undefined : depth.segmentZ - value.segmentZ,
        confidence: Math.min(depth.confidence, value.confidence),
      };
      if (!largestDepth || Math.abs(error) > Math.abs(largestDepth.error)) largestDepth = { part, error };
    }
  }
  const coverage = {
    joints: angleCoverage(target.coverage.joints, joints),
    segments: angleCoverage(target.coverage.segments, segments),
    cameraDepth: { ...compareCoverage(target.coverage.cameraDepth, cameraDepth), largestDifference: largestDepth },
  };
  const incomplete = Object.values(coverage).some(metric => metric.unavailableCount > 0);
  const status = largestDifference && largestDifference.ratio > 1 ? "not-matched" :
    largestDifference && !incomplete ? "matched" : "unavailable";
  return { status, scope: scope?.kind, segments, joints, cameraDepth, coverage, evidence: "monocular-world-landmarks", largestDifference };
}

export function analyzeBody3D(reference: PoseData, current: PoseData | undefined, scope?: ReferenceScope) {
  return compareSpatial(reference, current, scope?.joints, scope);
}

export function compareBodyLocal3D(reference: PoseData, current: PoseData, indices?: readonly number[]): MatchStatus {
  return compareSpatial(reference, current, indices).coverage.segments.status;
}
