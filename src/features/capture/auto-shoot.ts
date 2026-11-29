import { bodyJointVisibility, usableBodyJoint } from "../matching/match-policy";
import type { PoseData } from "../../types/pose";

export const autoShootPolicy = {
  holdMs: 1_000,
  countdownMs: 2_000,
  maxSampleGapMs: 500,
  maxJointTravelRatio: 0.04,
} as const;

const joints = Object.keys(bodyJointVisibility).map(Number) as (keyof typeof bodyJointVisibility)[];

export function isPoseStable(before: PoseData, after: PoseData) {
  const { width, height } = before.frame;
  if (width !== after.frame.width || height !== after.frame.height) return false;
  if (!joints.every(joint => usableBodyJoint(before.landmarks, joint) && usableBodyJoint(after.landmarks, joint))) {
    return false;
  }

  const ys = joints.map(joint => before.landmarks[joint].y);
  const bodyHeight = (Math.max(...ys) - Math.min(...ys)) * height;
  if (bodyHeight <= 0) return false;

  return joints.every(joint => {
    const original = before.landmarks[joint];
    const current = after.landmarks[joint];
    const distance = Math.hypot((current.x - original.x) * width, (current.y - original.y) * height);
    return distance <= bodyHeight * autoShootPolicy.maxJointTravelRatio;
  });
}

interface StableWindow {
  readonly startedAt: number;
  readonly sampledAt: number;
  readonly anchor: PoseData;
  readonly previous: PoseData;
}

interface AutoShootStep {
  window: StableWindow | null;
  countdown: number | null;
  shouldCapture: boolean;
}

/** A countdown can finish only on a fresh, eligible frame. */
export function advanceAutoShoot(
  window: StableWindow | null,
  pose: PoseData | undefined,
  sampledAt: number,
): AutoShootStep {
  if (!pose) return { window: null, countdown: null, shouldCapture: false };
  if (window && sampledAt <= window.sampledAt) {
    return { window: null, countdown: null, shouldCapture: false };
  }
  if (!window || sampledAt - window.sampledAt >= autoShootPolicy.maxSampleGapMs ||
      !isPoseStable(window.anchor, pose) || !isPoseStable(window.previous, pose)) {
    return {
      window: { startedAt: sampledAt, sampledAt, anchor: pose, previous: pose },
      countdown: null,
      shouldCapture: false,
    };
  }

  const elapsed = sampledAt - window.startedAt;
  const remaining = autoShootPolicy.holdMs + autoShootPolicy.countdownMs - elapsed;
  if (remaining <= 0) return { window: null, countdown: null, shouldCapture: true };
  return {
    window: { ...window, sampledAt, previous: pose },
    countdown: elapsed >= autoShootPolicy.holdMs ? Math.ceil(remaining / 1_000) : null,
    shouldCapture: false,
  };
}
