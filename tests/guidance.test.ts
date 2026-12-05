import { describe, expect, it } from "vitest";
import { buildGuidanceCandidates, type GuidanceAction } from "../src/features/guidance/guidance-engine";
import { advanceOneCue, oneCuePolicy } from "../src/features/guidance/one-cue-controller";
import { evaluateLiveMatch } from "../src/features/guidance/live-match";
import { subjectComposition } from "../src/features/composition/composition-matcher";
import type { Landmark, PoseData } from "../src/types/pose";
import type { ReferenceData } from "../src/types/reference";

function sample(): PoseData {
  const landmarks: Landmark[] = [];
  landmarks[0] = { x: 0.5, y: 0.2 };
  for (const [left, y, offset] of [
    [11, 0.31, 0.12], [13, 0.40, 0.15], [15, 0.49, 0.17],
    [23, 0.53, 0.10], [25, 0.66, 0.09], [27, 0.78, 0.10],
  ]) {
    landmarks[left] = { x: 0.5 - offset, y };
    landmarks[left + 1] = { x: 0.5 + offset, y };
  }
  return { frame: { width: 300, height: 400 }, landmarks };
}

const referencePose = sample();
const reference: ReferenceData = {
  id: "ref", analysisVersion: "test", pose: referencePose, composition: subjectComposition(referencePose.landmarks)!,
};

function frame(pose: PoseData | undefined, mode: "pose" | "full-composition" = "full-composition", mirror = false, requireFraming = mode === "full-composition") {
  return {
    pose, mode, mirror, requireFraming,
    match: evaluateLiveMatch(reference, pose, mode),
    orientation: { torso: "not-matched", head: "not-matched" } as const,
  };
}

describe("Guidance Engine", () => {
  it("promotes analysis issues ahead of pose, framing, and direction", () => {
    const absent = buildGuidanceCandidates(frame(undefined));
    expect(absent).toEqual([expect.objectContaining({ priority: "blocking", text: expect.stringContaining("인물을 찾지 못했습니다") })]);
    const source = sample();
    const pose = {
      ...source,
      landmarks: source.landmarks.map((joint, index) => index === 15 ? { ...joint, visibility: 0.1 } : joint),
    };
    const unavailable = buildGuidanceCandidates(frame(pose));
    expect(unavailable).toEqual([expect.objectContaining({ priority: "blocking", text: expect.stringContaining("왼쪽 손목") })]);
  });

  it("prioritizes framing, then normalized pose error, then direction", () => {
    const source = sample();
    const landmarks = source.landmarks.map((joint, index) => ({
      ...joint, x: joint.x + 0.13 + (index === 15 ? 0.20 : 0),
    }));
    const input = frame({ ...source, landmarks });
    const candidates = buildGuidanceCandidates(input);
    expect(candidates[0]).toMatchObject({ priority: "composition", text: expect.stringContaining("왼쪽") });
    expect(candidates.every(cue => cue.priority === "composition")).toBe(true);
    expect(candidates[0].actor).toBe("subject");

    const scored = {
      ...input, mode: "pose" as const, requireFraming: false,
      match: {
        ...input.match,
        poseAssessment: { status: "available" as const, result: {
          matched: false, jointErrors: { leftHip: 21, leftElbow: 20 },
        } },
      },
    };
    expect(buildGuidanceCandidates(scored)[0]).toMatchObject({
      key: "joint:leftElbow", text: "왼쪽 팔꿈치 각도를 레퍼런스에 맞춰 보세요.",
    });
  });

  it("interprets left and right in the displayed preview and omits composition in pose-only mode", () => {
    const source = sample();
    const pose = { ...source, landmarks: source.landmarks.map(joint => ({ ...joint, x: joint.x + 0.13 })) };
    const unmirrored = buildGuidanceCandidates(frame(pose));
    const mirrored = buildGuidanceCandidates(frame(pose, "full-composition", true));
    expect(unmirrored[0].text).toContain("왼쪽");
    expect(mirrored[0].text).toContain("오른쪽");
    expect(buildGuidanceCandidates(frame(pose, "pose")).every(cue => cue.priority === "direction")).toBe(true);
  });

  it("offers a distance correction for subject size and a frame correction for compound small errors", () => {
    const pose = sample();
    const scaled = { ...pose, landmarks: pose.landmarks.map(joint => ({
      ...joint, x: 0.5 + (joint.x - 0.5) * 0.7, y: 0.49 + (joint.y - 0.49) * 0.7,
    })) };
    expect(buildGuidanceCandidates(frame(scaled))[0].text).toContain("가까이");

    const compound = { ...pose, landmarks: pose.landmarks.map(joint => ({
      ...joint, x: 0.508 + (joint.x - 0.5) * 1.25, y: joint.y,
    })) };
    expect(buildGuidanceCandidates(frame(compound))[0].key).toBe("composition:frame");
  });

  it("asks for full body visibility in pose-only auto mode without adding a composition cue", () => {
    const source = sample();
    const pose = { ...source, landmarks: source.landmarks.map(joint => ({ ...joint, x: joint.x + 0.4 })) };
    const manual = buildGuidanceCandidates(frame(pose, "pose", false, false));
    const auto = buildGuidanceCandidates(frame(pose, "pose", false, true));
    expect(manual.every(cue => cue.priority === "direction")).toBe(true);
    expect(auto[0]).toMatchObject({ priority: "blocking", text: expect.stringContaining("화면 밖") });
  });
});

function cue(key: string, priority: GuidanceAction["priority"] = "pose"): GuidanceAction {
  return { key, priority, actor: "subject", text: key };
}

describe("One Cue stabilization", () => {
  const first = cue("left-arm");
  const second = cue("right-arm");

  it("settles a candidate and holds it through small differences in candidate score", () => {
    const a = { ...first, score: 2 };
    const b = { ...second, score: 2.1 };
    let state = advanceOneCue(undefined, [a], 0);
    state = advanceOneCue(state, [a], 480);
    expect(state.active?.action).toBe(a);
    for (let at = 680; at <= 2280; at += 200) state = advanceOneCue(state, [b, a], at);
    expect(state.active?.action).toBe(a);
    const worse = { ...b, score: 3 };
    expect(advanceOneCue(state, [worse, a], 2480).active?.action).toBe(worse);
  });

  it("keeps a resolved cue on screen briefly but immediately marks it ineligible for speech", () => {
    let state = advanceOneCue(undefined, [first], 0);
    state = advanceOneCue(state, [first], 480);
    state = advanceOneCue(state, [], 510);
    expect(state.active?.action).toBe(first);
    expect(state.eligible).toBe(false);
    state = advanceOneCue(state, [], 800);
    expect(advanceOneCue(state, [], 510 + oneCuePolicy.releaseMs).active).toBeUndefined();
  });

  it("requires the opposite cue to persist for longer", () => {
    const left = { ...first, oppositeKey: second.key };
    let state = advanceOneCue(undefined, [left], 0);
    state = advanceOneCue(state, [left], 480);
    for (const time of [500, 750, 1000, 1250, 1399]) {
      state = advanceOneCue(state, [second], time);
      expect(state.active?.action.key).not.toBe(second.key);
    }
    expect(advanceOneCue(state, [second], 1400).active?.action).toBe(second);
  });

  it("separates continuous loss of person from a genuine sample gap", () => {
    const blocking = { ...cue("lost-person", "blocking"), personMissing: true };
    let state = advanceOneCue(undefined, [blocking], 0);
    for (const time of [250, 500, 750, 1000]) {
      state = advanceOneCue(state, [blocking], time);
      expect(state.active).toBeUndefined();
    }
    expect(advanceOneCue(state, [blocking], 1099).active).toBeUndefined();
    expect(advanceOneCue(state, [blocking], 1100).active?.action).toBe(blocking);
    expect(advanceOneCue(state, [blocking], 1500).active).toBeUndefined();
    expect(advanceOneCue(state, [first], 999)).toBe(state);
  });
});

describe("actionable guidance from 2D measurements", () => {
  const anglePose = (a: number, b: number, indices: [number, number, number], visibility = 0.9): PoseData => {
    const [start, center, end] = indices;
    const landmarks: Landmark[] = [];
    const endpoint = (degrees: number) => ({
      x: 0.5 + Math.cos(degrees * Math.PI / 180) * 60 / 300,
      y: 0.5 + Math.sin(degrees * Math.PI / 180) * 60 / 400,
      visibility,
    });
    landmarks[start] = endpoint(a);
    landmarks[center] = { x: 0.5, y: 0.5, visibility };
    landmarks[end] = endpoint(b);
    return { frame: { width: 300, height: 400 }, landmarks };
  };
  const assess = (target: PoseData, pose: PoseData, scope: NonNullable<ReferenceData["scope"]>, mirror = false) => {
    const scoped = { ...reference, pose: target, scope, composition: reference.composition };
    const match = evaluateLiveMatch(scoped, pose, "pose");
    return { match, actions: buildGuidanceCandidates({
      mode: "pose", pose, match, mirror, requireFraming: false,
      orientation: { torso: "not-matched", head: "not-matched" },
    }) };
  };
  const armScope = {
    kind: "single-limb", angles: ["leftElbow"], segments: ["leftUpperArm", "leftForearm"],
    joints: [11, 13, 15], anchors: [11, 13, 15],
  } as const;

  it.each([
    ["leftElbow", [11, 13, 15], ["leftUpperArm", "leftForearm"], "왼팔"],
    ["rightKnee", [24, 26, 28], ["rightThigh", "rightLowerLeg"], "오른쪽 무릎"],
  ] as const)("distinguishes equal bend and extension errors for %s and suppresses related segments", (angle, ids, segments, label) => {
    const joints: [number, number, number] = [...ids];
    const scope = { ...armScope, angles: [angle], joints, anchors: joints, segments };
    const target = anglePose(180, 90, joints);
    const bend = assess(target, anglePose(180, 60, joints), scope);
    const extend = assess(target, anglePose(180, 120, joints), scope);
    expect(bend.actions.map(action => action.text)).toEqual([`${label}을 조금 더 굽혀 주세요.`]);
    expect(extend.actions.map(action => action.text)).toEqual([`${label}을 조금 펴 주세요.`]);
    expect(bend.match.poseAssessment).toMatchObject({ result: { jointErrors: { [angle]: 30 }, measurements: { joints: { [angle]: { deltaDegrees: -30 } } } } });
    expect(extend.match.poseAssessment).toMatchObject({ result: { jointErrors: { [angle]: 30 }, measurements: { joints: { [angle]: { deltaDegrees: 30 } } } } });
  });

  it("guides the endpoint up or down, and mirrors horizontal instructions only", () => {
    const ids: [number, number, number] = [11, 13, 15];
    const scope = { ...armScope, segments: ["leftForearm"] };
    const target = anglePose(180, 0, ids);
    expect(assess(target, anglePose(210, 30, ids), scope).actions[0].text).toContain("올려");
    expect(assess(target, anglePose(150, -30, ids), scope).actions[0].text).toContain("내려");
    const raised = anglePose(180, 90, ids);
    const turned = anglePose(210, 120, ids);
    expect(assess(raised, turned, scope).actions[0].text).toContain("오른쪽");
    expect(assess(raised, turned, scope, true).actions[0].text).toContain("왼쪽");
    expect(assess(raised, raised, scope).actions).toEqual([]);
  });

  it("uses general guidance when the accepted depth-free measurement has low confidence", () => {
    const ids: [number, number, number] = [11, 13, 15];
    const target = anglePose(180, 90, ids);
    const scope = { ...armScope, kind: "partial" as const };
    expect(assess(target, anglePose(180, 60, ids, 0.46), scope).actions[0].text).toContain("각도를 레퍼런스");
  });

  it("directs the camera up when the subject should appear lower", () => {
    const original = sample();
    const high = { ...original, landmarks: original.landmarks.map(point => ({ ...point, y: point.y - .12 })) };
    expect(buildGuidanceCandidates(frame(high))[0]).toMatchObject({ actor: "photographer", key: "composition:camera-up" });
  });
});

it("offers a measured torso correction when generic framing alone cannot explain a box mismatch", () => {
  const pose = sample();
  const compound = { ...pose, landmarks: pose.landmarks.map(joint => ({
    ...joint, x: 0.508 + (joint.x - 0.5) * 1.25,
  })) };
  const input = frame(compound);
  const yaw = { status: "not-matched", target: 0, current: 30, error: -30, tolerance: 18,
    leftOnScreenRight: true, evidence: "world-shoulders-and-hips" } as const;
  const lean = { status: "unavailable", tolerance: 7, evidence: "image-torso-axis" } as const;
  const shoulderTilt = { status: "unavailable", tolerance: 8, evidence: "image-shoulders" } as const;
  expect(buildGuidanceCandidates({
    ...input, orientation: { ...input.orientation, torsoAxes: { yaw, lean, shoulderTilt } },
  })[0]).toMatchObject({ advisory: true, visual: { kind: "torso-yaw" } });
  expect(input.match.composition).toBe("not-matched");
});
