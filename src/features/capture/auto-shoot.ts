import { bodyJointVisibility, usableBodyJoint } from "../matching/match-policy";
import { poseSegments, projectedDirection } from "../pose/pose-matcher";
import type { PoseData } from "../../types/pose";

export const autoShootPolicy = {
  holdMs: 1_000,
  countdownMs: 2_000,
  maxSampleGapMs: 500,
  wobbleGraceMs: 250,
  preferExactMs: 400,
  nearMatchMultiplier: 1.2,
  maxCommonTravelRatio: 0.08,
  maxCompositionCommonTravelRatio: 0.06,
  maxJointTravelRatio: 0.04,
  maxSegmentDriftDegrees: 18,
} as const;

const joints = Object.keys(bodyJointVisibility).map(Number) as (keyof typeof bodyJointVisibility)[];

export function isPoseStable(before: PoseData, after: PoseData, indices: readonly number[] = joints, segments?: readonly string[], maxCommonTravelRatio = 0, multiplier = 1) {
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

  const movements = indices.map(index => ({
    x: (after.landmarks[index].x - before.landmarks[index].x) * width,
    y: (after.landmarks[index].y - before.landmarks[index].y) * height,
  }));
  const median = (axis: "x" | "y") => {
    const values = movements.map(point => point[axis]).sort((a, b) => a - b);
    return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
  };
  const x = maxCommonTravelRatio > 0 ? median("x") : 0;
  const y = maxCommonTravelRatio > 0 ? median("y") : 0;
  if (Math.hypot(x, y) > bodyHeight * maxCommonTravelRatio * multiplier) return false;
  const positionsStable = movements.every(point =>
    Math.hypot(point.x - x, point.y - y) <= bodyHeight * autoShootPolicy.maxJointTravelRatio * multiplier);
  return positionsStable && poseSegments.every(([key, from, to]) => {
    if (segments && !segments.includes(key)) return true;
    if (!indices.includes(from) || !indices.includes(to)) return true;
    const original = projectedDirection(before, from, to);
    const current = projectedDirection(after, from, to);
    if (!original || !current) return false;
    const dot = original.unit.x * current.unit.x + original.unit.y * current.unit.y;
    return dot >= Math.cos(autoShootPolicy.maxSegmentDriftDegrees * multiplier * Math.PI / 180);
  });
}

export interface StableWindow<T> {
  readonly startedAt: number;
  readonly sampledAt: number;
  readonly anchor: T;
  readonly previous: T;
  readonly pause?: { since: number; lastValidAt: number; reason: AutoStopReason };
}

export type AutoStopReason = "movement" | "alignment" | "analysis" | "eyes";
export type CaptureAlignment = "matched" | "acceptable" | "near" | AutoStopReason;

export function isCaptureReady(alignment: CaptureAlignment): alignment is "matched" | "acceptable" {
  return alignment === "matched" || alignment === "acceptable";
}

type Stability<T> = (a: T, b: T, multiplier?: number) => boolean;

interface AutoShootStep<T> {
  window: StableWindow<T> | null;
  countdown: number | null;
  shouldCapture: boolean;
  anchor?: T;
  reason?: AutoStopReason;
}

export function advanceAutoShoot(
  window: StableWindow<PoseData> | null, pose: PoseData | undefined, sampledAt: number, indices?: readonly number[],
): AutoShootStep<PoseData>;
export function advanceAutoShoot<T>(
  window: StableWindow<T> | null, pose: T | undefined, sampledAt: number, stable: Stability<T>,
  alignment?: CaptureAlignment,
): AutoShootStep<T>;
export function advanceAutoShoot<T>(
  window: StableWindow<T> | null, pose: T | undefined, sampledAt: number,
  stability?: readonly number[] | Stability<T>, alignment: CaptureAlignment = "matched",
): AutoShootStep<T> {
  const stable = typeof stability === "function" ? stability :
    (a: T, b: T, multiplier?: number) => isPoseStable(a as PoseData, b as PoseData, stability, undefined, 0, multiplier);
  const stopped = (reason: AutoStopReason): AutoShootStep<T> => ({ window: null, countdown: null, shouldCapture: false, reason });
  if (alignment !== "acceptable" && alignment !== "matched" && alignment !== "near") return stopped(alignment);
  if (pose === undefined || (window && sampledAt <= window.sampledAt)) return stopped("analysis");
  if (window && sampledAt - window.sampledAt >= autoShootPolicy.maxSampleGapMs) return stopped("analysis");

  const start = (reason?: AutoStopReason): AutoShootStep<T> => alignment === "near" ? stopped(reason ?? "alignment") : {
    window: { startedAt: sampledAt, sampledAt, anchor: pose, previous: pose },
    countdown: null, shouldCapture: false, ...(reason && { reason }),
  };

  if (!window) return start();
  const delay = window.pause;
  if (delay && sampledAt - delay.since >= autoShootPolicy.wobbleGraceMs) return start(delay.reason);

  const within = (factor: number) => stable(window.anchor, pose, factor) && stable(window.previous, pose, factor);
  if (alignment === "near" || !within(1)) {
    const reason = alignment === "near" ? "alignment" : "movement";
    if (!within(autoShootPolicy.nearMatchMultiplier)) return start("movement");
    const pause = delay ?? { since: sampledAt, lastValidAt: window.sampledAt, reason };
    return {
      window: { ...window, pause, sampledAt },
      countdown: countdownAt(pause.lastValidAt - window.startedAt),
      shouldCapture: false,
    };
  }

  // The interval ending at the first outlier was not demonstrated to be stable.
  const startedAt = window.startedAt + (delay ? sampledAt - delay.lastValidAt : 0);
  const elapsed = sampledAt - startedAt;
  if (elapsed >= autoShootPolicy.holdMs + autoShootPolicy.countdownMs) {
    return { window: null, countdown: null, shouldCapture: true, anchor: window.anchor };
  }
  return {
    window: { startedAt, sampledAt, anchor: window.anchor, previous: pose },
    countdown: countdownAt(elapsed), shouldCapture: false,
  };
}

function countdownAt(elapsed: number) {
  return elapsed >= autoShootPolicy.holdMs
    ? Math.ceil((autoShootPolicy.holdMs + autoShootPolicy.countdownMs - elapsed) / 1_000) : null;
}
