import { bodyJointVisibility, usableBodyJoint } from "../matching/match-policy";
import { poseSegments, projectedDirection } from "../pose/pose-matcher";
import type { PoseData } from "../../types/pose";

export const autoShootPolicy = {
  holdMs: 1_000,
  countdownMs: 2_000,
  maxSampleGapMs: 500,
  maxJointTravelRatio: 0.04,
  maxSegmentDriftDegrees: 18,
} as const;

const joints = Object.keys(bodyJointVisibility).map(Number) as (keyof typeof bodyJointVisibility)[];

export function isPoseStable(before: PoseData, after: PoseData, indices: readonly number[] = joints, segments?: readonly string[]) {
  const { width, height } = before.frame;
  if (width !== after.frame.width || height !== after.frame.height) return false;
  if (!indices.length || !indices.every(joint => usableBodyJoint(before.landmarks, joint as typeof joints[number]) && usableBodyJoint(after.landmarks, joint as typeof joints[number]))) {
    return false;
  }

  const ys = indices.map(joint => before.landmarks[joint].y);
  const xs = indices.map(joint => before.landmarks[joint].x);
  const vertical = (Math.max(...ys) - Math.min(...ys)) * height;
  const distance = (a: number, b: number) => Math.hypot(
    (before.landmarks[a].x - before.landmarks[b].x) * width,
    (before.landmarks[a].y - before.landmarks[b].y) * height,
  );
  const bodyHeight = indices.length === 3
    ? distance(indices[0], indices[1]) + distance(indices[1], indices[2])
    : indices.length === joints.length
      ? vertical : Math.hypot(vertical, (Math.max(...xs) - Math.min(...xs)) * width);
  if (bodyHeight <= 0) return false;

  const positionsStable = indices.every(joint => {
    const original = before.landmarks[joint];
    const current = after.landmarks[joint];
    const distance = Math.hypot((current.x - original.x) * width, (current.y - original.y) * height);
    return distance <= bodyHeight * autoShootPolicy.maxJointTravelRatio;
  });
  return positionsStable && poseSegments.every(([key, from, to]) => {
    if (segments && !segments.includes(key)) return true;
    if (!indices.includes(from) || !indices.includes(to)) return true;
    const original = projectedDirection(before, from, to);
    const current = projectedDirection(after, from, to);
    if (!original || !current) return false;
    const dot = original.unit.x * current.unit.x + original.unit.y * current.unit.y;
    return dot >= Math.cos(autoShootPolicy.maxSegmentDriftDegrees * Math.PI / 180);
  });
}

export interface StableWindow<T> {
  readonly startedAt: number;
  readonly sampledAt: number;
  readonly anchor: T;
  readonly previous: T;
}

interface AutoShootStep<T> {
  window: StableWindow<T> | null;
  countdown: number | null;
  shouldCapture: boolean;
  anchor?: T;
}

/** A countdown can finish only on a fresh, eligible frame. */
export function advanceAutoShoot(
  window: StableWindow<PoseData> | null, pose: PoseData | undefined, sampledAt: number, indices?: readonly number[],
): AutoShootStep<PoseData>;
export function advanceAutoShoot<T>(
  window: StableWindow<T> | null, pose: T | undefined, sampledAt: number, stable: (a: T, b: T) => boolean,
): AutoShootStep<T>;
export function advanceAutoShoot<T>(
  window: StableWindow<T> | null, pose: T | undefined, sampledAt: number,
  stability?: readonly number[] | ((a: T, b: T) => boolean),
): AutoShootStep<T> {
  const stable = typeof stability === "function" ? stability :
    (a: T, b: T) => isPoseStable(a as PoseData, b as PoseData, stability);
  if (!pose) return { window: null, countdown: null, shouldCapture: false };
  if (window && sampledAt <= window.sampledAt) {
    return { window: null, countdown: null, shouldCapture: false };
  }
  if (!window || sampledAt - window.sampledAt >= autoShootPolicy.maxSampleGapMs ||
      !stable(window.anchor, pose) || !stable(window.previous, pose)) {
    return {
      window: { startedAt: sampledAt, sampledAt, anchor: pose, previous: pose },
      countdown: null,
      shouldCapture: false,
    };
  }

  const elapsed = sampledAt - window.startedAt;
  const remaining = autoShootPolicy.holdMs + autoShootPolicy.countdownMs - elapsed;
  if (remaining <= 0) return { window: null, countdown: null, shouldCapture: true, anchor: window.anchor };
  return {
    window: { ...window, sampledAt, previous: pose },
    countdown: elapsed >= autoShootPolicy.holdMs ? Math.ceil(remaining / 1_000) : null,
    shouldCapture: false,
  };
}
