import { describe, expect, it } from "vitest";
import { advanceAutoShoot, autoShootPolicy, isPoseStable } from "../src/features/capture/auto-shoot";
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

describe("temporary wobble", () => {
  it("compensates small coherent translation without excusing local movement or large drift", () => {
    expect(isPoseStable(pose(), pose(0.009))).toBe(false);
    expect(isPoseStable(pose(), pose(0.009), undefined, undefined, autoShootPolicy.maxCommonTravelRatio)).toBe(true);
    expect(isPoseStable(pose(), pose(0.035), undefined, undefined, autoShootPolicy.maxCommonTravelRatio)).toBe(false);
    const shiftedWrist = { ...pose(0.009), landmarks: pose(0.009).landmarks.map((point, index) =>
      index === 15 ? { ...point, x: point.x + 0.05 } : point) };
    expect(isPoseStable(pose(), shiftedWrist, undefined, undefined, autoShootPolicy.maxCommonTravelRatio)).toBe(false);
  });

  it("freezes the countdown for a short outlier and excludes the invalid time", () => {
    let step = feed(2_900);
    const stable = () => true;
    step = advanceAutoShoot(step.window, pose(), 3_000, stable, "near");
    expect(step).toMatchObject({ countdown: 1, shouldCapture: false });
    step = advanceAutoShoot(step.window, pose(), 3_200, stable);
    expect(step).toMatchObject({ countdown: 1, shouldCapture: false });
    expect(advanceAutoShoot(step.window, pose(), 3_300, stable).shouldCapture).toBe(true);
  });

  it("does not open a hold on near-only samples, and resets a long outlier or missing evidence", () => {
    const stable = () => true;
    expect(advanceAutoShoot(null, pose(), 0, stable, "near").window).toBeNull();
    const paused = advanceAutoShoot(feed(1_900).window, pose(), 2_000, stable, "near");
    expect(advanceAutoShoot(paused.window, pose(), 2_100, stable, "analysis")).toMatchObject({ window: null, reason: "analysis" });
    expect(advanceAutoShoot(paused.window, pose(), 2_250, stable)).toMatchObject({
      countdown: null, reason: "alignment", window: { startedAt: 2_250 },
    });
  });

  it("starts one countdown on a repeated translation fixture that previously restarted", () => {
    function replay(compensate: boolean) {
      const stable = (before: PoseData, after: PoseData, multiplier = 1) =>
        isPoseStable(before, after, undefined, undefined, compensate ? autoShootPolicy.maxCommonTravelRatio : 0, compensate ? multiplier : 1);
      let step = advanceAutoShoot(null, pose(), 0, stable);
      let entries = 0;
      for (let t = 100; t <= 6_000; t += 100) {
        const offset = t >= 1_300 && t <= 2_500 && t % 200 === 100 ? 0.009 : 0;
        const next = advanceAutoShoot(step.window, pose(offset), t, stable);
        if (next.countdown !== null && step.countdown === null) entries++;
        if (next.shouldCapture) return { at: t, entries };
        step = next;
      }
      return { at: Infinity, entries };
    }
    expect(replay(false)).toEqual({ at: 5_600, entries: 2 });
    expect(replay(true)).toEqual({ at: 3_000, entries: 1 });
  });

  it("allows a small local-motion outlier but resets if instability accumulates from the anchor", () => {
    const stable = (a: number, b: number, factor = 1) => Math.abs(a - b) <= factor;
    let step = advanceAutoShoot<number>(null, 0, 0, stable);
    step = advanceAutoShoot(step.window, 0.5, 300, stable);
    step = advanceAutoShoot(step.window, 1.1, 400, stable);
    expect(step.window?.pause?.reason).toBe("movement");
    step = advanceAutoShoot(step.window, 1.21, 500, stable);
    expect(step).toMatchObject({ reason: "movement", window: { startedAt: 500 } });
  });
});
