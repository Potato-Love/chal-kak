import type { Landmark, PoseData } from "../../types/pose";
import type { MatchStatus } from "../../types/matching";
import { inFrame, matchPolicy, usableLandmark } from "../matching/match-policy";

type Vec3 = readonly [number, number, number];
interface BodyAxes { x: Vec3; y: Vec3; z: Vec3 }

const limbs = [[11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28]];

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

function bodyAxes(pose: PoseData): BodyAxes | undefined {
  const leftShoulder = worldJoint(pose, 11);
  const rightShoulder = worldJoint(pose, 12);
  const leftHip = worldJoint(pose, 23);
  const rightHip = worldJoint(pose, 24);
  if (!leftShoulder || !rightShoulder || !leftHip || !rightHip) return;
  const x = unit(subtract(leftShoulder, rightShoulder));
  const up = unit(subtract(midpoint(leftShoulder, rightShoulder), midpoint(leftHip, rightHip)));
  const z = x && up && unit(cross(x, up));
  const y = z && x && unit(cross(z, x));
  return x && y && z ? { x, y, z } : undefined;
}

function limbDirection(pose: PoseData, axes: BodyAxes, start: number, end: number): Vec3 | undefined {
  const a = worldJoint(pose, start);
  const b = worldJoint(pose, end);
  const direction = a && b && unit(subtract(b, a));
  return direction && [dot(direction, axes.x), dot(direction, axes.y), dot(direction, axes.z)];
}

export function compareBodyLocal3D(reference: PoseData, current: PoseData, indices?: readonly number[]): MatchStatus {
  const targetAxes = bodyAxes(reference);
  const currentAxes = bodyAxes(current);
  if (!targetAxes || !currentAxes) return "unavailable";

  const errors = limbs.flatMap(([start, end]) => {
    if (indices && (!indices.includes(start) || !indices.includes(end))) return [];
    const target = limbDirection(reference, targetAxes, start, end);
    const actual = limbDirection(current, currentAxes, start, end);
    if (!target || !actual) return [];
    return [Math.acos(Math.max(-1, Math.min(1, dot(target, actual)))) * 180 / Math.PI];
  });
  if (errors.length < 4) return "unavailable";
  return errors.every(error => error <= matchPolicy.depthSegmentDegrees) ? "matched" : "not-matched";
}
