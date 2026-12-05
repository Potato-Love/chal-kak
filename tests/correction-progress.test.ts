import { describe, expect, it } from "vitest";
import { stampGuidanceObservations } from "../src/features/guidance/adaptive-match";
import { observeCorrection } from "../src/features/guidance/correction-progress";
import type { GuidanceAction } from "../src/features/guidance/guidance-engine";
import { advanceOneCue, type OneCueState } from "../src/features/guidance/one-cue-controller";

function axis(key: string, error: number, observedAt?: number, correctionGroup = "face-orientation"): GuidanceAction {
  return {
    key, oppositeKey: key + "-opposite", score: error, text: key, priority: "direction", actor: "subject",
    correctionGroup, observedAt, evidence: { space: "source-image", unit: "image-ratio", normalizedError: error },
  };
}

function measure(errors: number[]) {
  return errors.reduce<ReturnType<typeof observeCorrection>>((state, error, index) =>
    observeCorrection(state, "yaw", axis("yaw", error).evidence, index * 200), undefined);
}

describe("correction progress", () => {
  it("separates trends, a stable stall, the tolerance and missing measurements", () => {
    expect(measure([3, 2.8, 2.6, 2.4, 2.2])?.status).toBe("improving");
    expect(measure([2, 2.3, 2.5, 2.8, 3])?.status).toBe("worsening");
    expect(measure([2, 2, 2, 2, 3.6])?.status).toBe("correction-needed");
    expect(measure(Array(18).fill(2))?.status).toBe("stalled");
    expect(measure([1.3, 1.18, 1.17, 1.19])?.status).toBe("near");
    expect(measure([1.3, 1.18, 1.17, 1.19, 0.99])?.status).toBe("matched");
    expect(measure([NaN])?.status).toBe("unavailable");
    expect(observeCorrection(undefined, "generic-framing", undefined, 0)).toBeUndefined();
  });

  it("deduplicates reused face observations and ignores stale source timestamps", () => {
    const actions = [axis("yaw", 2), { ...axis("frame", 2), priority: "composition" as const, correctionGroup: "composition" }];
    const frame = { faceSampledAt: 1_000, poseSampledAt: 1_190 };
    const [yaw, bodyFrame] = stampGuidanceObservations(actions, frame, false, 1_200);
    expect([yaw.observedAt, bodyFrame.observedAt]).toEqual([1_000, 1_190]);
    expect(yaw.expiresAt).toBe(1_250);
    expect(stampGuidanceObservations(actions, frame, true, 1_250)).toEqual([]);
    const previous = observeCorrection(undefined, "yaw", yaw.evidence, yaw.observedAt);
    expect(observeCorrection(previous, "yaw", axis("yaw", 4).evidence, yaw.observedAt)).toBe(previous);
    expect(observeCorrection(previous, "yaw-opposite", yaw.evidence, yaw.observedAt)?.samples).toHaveLength(1);
  });

  it("keeps an improving face axis and publishes its latest evidence under the same action", () => {
    let state: OneCueState | undefined;
    for (let at = 0; at < 2_200; at += 200) {
      const yaw = axis("yaw", 4 - at / 1000, at);
      const pitch = axis("pitch", at < 800 ? 2 : 6, at);
      state = advanceOneCue(state, at < 800 ? [yaw, pitch] : [pitch, yaw], at);
    }
    expect(state?.active?.action.key).toBe("yaw");
    expect(state?.active?.action.evidence?.normalizedError).toBe(2);
    expect(state?.progress?.status).toBe("improving");
  });

  it("redirects a stalled cue only to a relevant candidate and does not cycle between valid axes", () => {
    let state: OneCueState | undefined;
    const changes = new Set<string>();
    for (let at = 0; at <= 26_000; at += 200) {
      const yaw = axis("yaw", 3, at);
      const pitch = axis("pitch", 2, at);
      const unsupported = axis("other", 4, at, "torso");
      state = advanceOneCue(state, [yaw, unsupported, pitch], at);
      if (state.active) changes.add(state.active.action.key);
    }
    expect([...changes]).toEqual(["yaw", "pitch"]);
    expect(state?.active?.action.key).toBe("pitch");
    expect(state?.progress?.status).toBe("stalled");
    expect(advanceOneCue(state, [], 26_200).progress).toBeUndefined();
  });

  it("does not replace a stalled correction when no related candidate is measured", () => {
    let state: OneCueState | undefined;
    for (let at = 0; at <= 5_000; at += 200) {
      state = advanceOneCue(state, [axis("yaw", 3, at), axis("pitch", 2)], at);
    }
    expect(state?.active?.action.key).toBe("yaw");
    expect(state?.progress?.status).toBe("stalled");
  });

  it("withdraws progress immediately on a blocking cue", () => {
    const action = axis("yaw", 3, 0);
    let state = advanceOneCue(undefined, [action], 0);
    state = advanceOneCue(state, [axis("yaw", 3, 480)], 480);
    expect(state.eligible).toBe(true);
    state = advanceOneCue(state, [{ ...action, key: "subject-missing", priority: "blocking" }, action], 550);
    expect(state.eligible).toBe(false);
    expect(state.progress).toBeUndefined();
  });
});
