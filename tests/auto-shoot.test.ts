import { describe, expect, it } from "vitest";
import { advanceAutoShoot, isPoseStable } from "../src/features/capture/auto-shoot";
import type { PoseData } from "../src/types/pose";

function pose(offset = 0): PoseData {
  return {
    frame: { width: 600, height: 400 },
    landmarks: Array.from({ length: 33 }, (_, i) => ({
      x: 0.5 + offset + (i % 2) * 0.15,
      y: 0.25 + (i / 33) * 0.65,
    })),
  };
}

function feed(through: number, sample: (time: number) => PoseData | undefined = () => pose()) {
  let step = advanceAutoShoot(null, sample(0), 0);
  for (let t = 100; t <= through; t += 100) {
    step = advanceAutoShoot(step.window, sample(t), t);
  }
  return step;
}

describe("automatic shutter", () => {
  it("waits one second and advances the two-second countdown only on new frames", () => {
    expect(feed(900)).toMatchObject({ countdown: null, shouldCapture: false });
    expect(feed(1_000)).toMatchObject({ countdown: 2, shouldCapture: false });
    expect(feed(2_000)).toMatchObject({ countdown: 1, shouldCapture: false });
    expect(feed(2_900)).toMatchObject({ countdown: 1, shouldCapture: false });
    expect(feed(3_000)).toEqual({ window: null, countdown: null, shouldCapture: true, anchor: pose() });
  });

  it("restarts the hold when movement accumulates even if adjacent frames look stable", () => {
    expect(isPoseStable(pose(), pose(0.003))).toBe(true);
    expect(isPoseStable(pose(), pose(0.03))).toBe(false);
    expect(feed(3_000, t => pose(t * 0.00003))).toMatchObject({ countdown: null, shouldCapture: false });
  });

  it("preserves the hold anchor for the final shutter frame", () => {
    const step = feed(3_000, time => pose(time * 0.006 / 3_000));
    expect(step.shouldCapture).toBe(true);
    expect(step.anchor).toEqual(pose());
    expect(isPoseStable(pose(0.006), pose(0.012))).toBe(true);
    expect(isPoseStable(step.anchor!, pose(0.012))).toBe(false);
  });

  it("cancels on loss of a qualifying frame and requires a fresh hold", () => {
    expect(feed(3_000, t => t === 2_400 ? undefined : pose()))
      .toMatchObject({ countdown: null, shouldCapture: false });
  });

  it("rejects duplicate, old and stalled samples at the end of the countdown", () => {
    const almost = feed(2_900);
    for (const time of [2_900, 2_800, 3_400]) {
      expect(advanceAutoShoot(almost.window, pose(), time)).toMatchObject({ countdown: null, shouldCapture: false });
    }
  });

  it("rejects lost joints or a source size change as motion evidence", () => {
    const before = pose();
    const landmarks = before.landmarks.map((point, index) => index === 15 ? { ...point, visibility: 0 } : point);
    expect(isPoseStable(before, { ...before, landmarks })).toBe(false);
    expect(isPoseStable(before, { ...before, frame: { width: 400, height: 600 } })).toBe(false);
  });
});
