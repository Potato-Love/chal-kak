import { describe, expect, it } from "vitest";
import { diagnoseCapture } from "../src/features/capture/post-capture-diagnosis";
import { autoFrameAlignment, buildAdaptiveGuidance, evaluateAdaptiveMatch, stableAdaptiveFrame } from "../src/features/guidance/adaptive-match";
import { validateReference } from "../src/features/reference/reference-validator";
import { poseCues } from "../src/features/guidance/guidance-engine";
import { matchPose, poseAngles } from "../src/features/pose/pose-matcher";
import type { Landmark, PoseData } from "../src/types/pose";

const frame = { width: 300, height: 400 };
function pose([a, b, c]: readonly [number, number, number], turn: number, rotation = 0): PoseData {
  const landmarks: Landmark[] = [];
  const ray = (degrees: number): Landmark => {
    const angle = degrees * Math.PI / 180;
    return { x: .5 + .2 * Math.cos(angle), y: .5 + .15 * Math.sin(angle), visibility: 1 };
  };
  landmarks[a] = ray(180 + rotation);
  landmarks[b] = { x: .5, y: .5, visibility: 1 };
  landmarks[c] = ray(turn + rotation);
  return { frame, landmarks };
}

describe("practical pose tolerances", () => {
  it.each([
    ["leftElbow", 19, 19.1],
    ["rightKnee", 19, 19.1],
  ] as const)("uses the inclusive 19° exact limit for %s", (name, within, outside) => {
    const [, a, b, c] = poseAngles.find(([joint]) => joint === name)!;
    const ids = [a, b, c] as const;
    const scope = { kind: "partial" as const, joints: ids, anchors: ids, angles: [name], segments: [] };
    const target = pose(ids, 45);
    expect(matchPose(target, pose(ids, 45 + within), scope)).toMatchObject({ result: { matched: true } });
    expect(matchPose(target, pose(ids, 45 + outside), scope)).toMatchObject({ result: { matched: false } });
    const validated = validateReference("limb", "test", frame, [target.landmarks]);
    if (!validated.ok) throw new Error(validated.message);
    const selection = { reference: validated.reference, mode: "pose" as const, selectedAtMs: 0 };
    const classify = (delta: number) => autoFrameAlignment(selection, evaluateAdaptiveMatch(selection, { pose: pose(ids, 45 + delta, -2) }));
    expect(classify(19)).toBe("matched");
    expect(classify(20)).toBe("acceptable");
    expect(classify(20.1)).toBe("near");
  });

  it("accepts a 25° distal error for an extended scope and rejects it for a single limb", () => {
    const ids = [11, 13, 15] as const;
    const scope = { kind: "partial" as const, joints: ids, anchors: ids, angles: ["leftElbow"], segments: ["leftUpperArm", "leftForearm"] };
    const target = pose(ids, 45);
    const current = pose(ids, 52, 18);
    expect(matchPose(target, current, scope)).toMatchObject({ result: { matched: true, segmentErrors: {
      leftUpperArm: expect.closeTo(18), leftForearm: expect.closeTo(25),
    } } });
    expect(matchPose(target, current, { ...scope, kind: "single-limb" })).toMatchObject({ result: { matched: false } });
    expect(matchPose(target, pose(ids, 45, 25), scope)).toMatchObject({ result: { matched: false } });
    expect(matchPose(target, pose(ids, 63, 18), scope)).toMatchObject({ result: { matched: false } });
    const hidden = pose(ids, 45);
    (hidden.landmarks as Landmark[])[15] = { ...hidden.landmarks[15], visibility: .1 };
    expect(matchPose(target, hidden, scope)).toEqual({ status: "unavailable" });
  });

  it("applies the different distal limit through live and shutter alignment for registered references", () => {
    const ids = [11, 13, 15] as const;
    const target = pose(ids, 45);
    const current = pose(ids, 56, 18);
    const withBody = (source: PoseData) => {
      const landmarks = source.landmarks.slice();
      for (const [index, x, y] of [
        [12, .33, .45], [14, .32, .56], [16, .29, .67], [23, .59, .69], [24, .39, .69],
        [25, .61, .8], [26, .38, .81], [27, .6, .91], [28, .37, .9],
      ]) landmarks[index] = { x, y, visibility: 1 };
      return { ...source, landmarks };
    };
    for (const kind of ["full", "single-limb"] as const) {
      const raw = kind === "full" ? withBody(target) : target;
      const reference = validateReference("arm", "test", frame, [raw.landmarks]);
      expect(reference.ok).toBe(true);
      if (!reference.ok) continue;
      expect(reference.reference.scope?.kind).toBe(kind);
      const selection = { reference: reference.reference, mode: "pose" as const, selectedAtMs: 0 };
      const match = evaluateAdaptiveMatch(selection, { pose: kind === "full" ? withBody(current) : current });
      expect(autoFrameAlignment(selection, match)).toBe(kind === "full" ? "acceptable" : "alignment");
    }
  });

  it("keeps the single-limb length limit separate from the wider frame edges", () => {
    const target = pose([11, 13, 15], 45);
    const validated = validateReference("limb", "test", frame, [target.landmarks]);
    if (!validated.ok) throw new Error(validated.message);
    expect(validated.reference.scope?.kind).toBe("single-limb");
    const selection = { reference: validated.reference, mode: "full-composition" as const, selectedAtMs: 0 };
    const resized = (lengthDifference: number) => {
      // This fixture's two segments each span .15 of the guide height.
      const scale = 1 + lengthDifference / .30;
      return { pose: { ...target, landmarks: target.landmarks.map(point => ({
        ...point, x: .5 + (point.x - .5) * scale, y: .5 + (point.y - .5) * scale,
      })) } };
    };
    const evaluate = (delta: number) => evaluateAdaptiveMatch(selection, resized(delta));
    expect(autoFrameAlignment(selection, evaluate(.045))).toBe("matched");
    const tooLong = evaluate(.05);
    expect(tooLong).toMatchObject({ pose: "matched", composition: "not-matched", autoShootMatch: false,
      compositionAssessment: { result: { limbSizeDelta: expect.closeTo(-.05) } } });
    expect(autoFrameAlignment(selection, tooLong)).toBe("near");
    expect(autoFrameAlignment(selection, evaluate(.055))).toBe("alignment");
    const reviewMatch = evaluate(.075);
    const review = diagnoseCapture({ referenceId: "limb", mode: selection.mode, capturedAtMs: 1, status: reviewMatch.status,
      pose: reviewMatch.poseAssessment, composition: reviewMatch.compositionAssessment, scope: reviewMatch.scope });
    expect(review.composition).toBe("보정 필요");
  });

  it("does not require a hip-only shoulder in pose mode and still requires core or framing landmarks", () => {
    const landmarks: Landmark[] = [];
    for (const [index, x, y] of [[11, .5, .32], [23, .5, .57], [25, .65, .78], [24, .34, .58], [26, .28, .78]]) {
      landmarks[index] = { x, y, visibility: 1 };
    }
    const reference = validateReference("partial", "test", frame, [landmarks]);
    if (!reference.ok) throw new Error(reference.message);
    const selection = { reference: reference.reference, mode: "pose" as const, selectedAtMs: 0 };
    const current = landmarks.slice();
    current[11] = { ...current[11], visibility: .1 };
    const observation = { pose: { frame, landmarks: current } };
    expect(evaluateAdaptiveMatch(selection, observation)).toMatchObject({ autoShootMatch: true, missing: [] });
    expect(stableAdaptiveFrame(selection, observation, observation)).toBe(true);
    expect(evaluateAdaptiveMatch({ ...selection, mode: "full-composition" }, observation).autoShootMatch).toBe(false);
    const lost = current.slice();
    lost[25] = { ...lost[25], visibility: .1 };
    expect(evaluateAdaptiveMatch(selection, { pose: { frame, landmarks: lost } }).autoShootMatch).toBe(false);
  });

  it("does not show a framing correction for a visible, flat reduced pose", () => {
    const landmarks: Landmark[] = [];
    for (const [index, x, y] of [[11, .46, .36], [23, .5, .5], [25, .5, .76], [24, .5, .56], [26, .5, .84]]) {
      landmarks[index] = { x, y, visibility: 1 };
    }
    const reference = validateReference("vertical", "test", frame, [landmarks]);
    if (!reference.ok) throw new Error(reference.message);
    const selection = { reference: reference.reference, mode: "pose" as const, selectedAtMs: 0 };
    const current = landmarks.slice();
    current[11] = { ...current[11], visibility: .1 };
    const observation = { pose: { frame, landmarks: current } };
    const match = evaluateAdaptiveMatch(selection, observation);
    expect(match).toMatchObject({ autoShootMatch: true, currentBounds: { width: 0 } });
    expect(match.points[25].y).toBeCloseTo(.76);
    expect(buildAdaptiveGuidance(selection, observation, match, false, true, false, true)).toEqual([]);
  });

  it("keeps a hip difference as advice with a matched thigh and preserves it for Review", () => {
    const ids = [11, 23, 25] as const;
    const scope = { kind: "partial" as const, joints: ids, anchors: ids, angles: ["leftHip"], segments: ["leftThigh"] };
    const target = pose(ids, 45);
    const current = pose(ids, 10, 35);
    const poseAssessment = matchPose(target, current, scope);
    expect(poseAssessment).toMatchObject({ result: { matched: true, jointErrors: { leftHip: expect.closeTo(35) } } });
    expect(poseCues({ poseAssessment, scope }, false)[0]).toMatchObject({ advisory: true, key: "joint:leftHip" });
    const review = diagnoseCapture({ referenceId: "hip", mode: "pose", capturedAtMs: 1, status: "matched", pose: poseAssessment, scope });
    expect(review.pose).toBe("일치");
    expect(review.details).toContainEqual({ label: "왼쪽 골반 각도 참고", result: "35° 차이" });
    expect(matchPose(target, current, { ...scope, segments: [] })).toEqual({ status: "unavailable" });
  });
});
