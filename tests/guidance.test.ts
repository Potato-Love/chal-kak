import { describe, expect, it } from "vitest";
import { buildGuidanceCandidates, type GuidanceAction } from "../src/features/guidance/guidance-engine";
import { advanceOneCue } from "../src/features/guidance/one-cue-controller";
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
    expect(candidates.some(cue => cue.priority === "pose")).toBe(true);
    expect(candidates.slice(-2).map(cue => cue.key)).toEqual(["direction:torso", "direction:head"]);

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
    expect(buildGuidanceCandidates(frame(scaled))[0].text).toContain("더 크게");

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

  it("settles a candidate for 300ms and keeps an eligible cue for 900ms", () => {
    let state = advanceOneCue(undefined, [first, second], 0);
    state = advanceOneCue(state, [first, second], 299);
    expect(state.active).toBeUndefined();
    state = advanceOneCue(state, [first, second], 300);
    expect(state.active?.action).toBe(first);
    for (const time of [500, 700, 900, 1100, 1199]) {
      state = advanceOneCue(state, [second, first], time);
      expect(state.active?.action).toBe(first);
    }
    expect(advanceOneCue(state, [second, first], 1200).active?.action).toBe(second);
  });

  it("rejects flickering candidates and clears a resolved cue immediately", () => {
    let state = advanceOneCue(undefined, [first], 0);
    state = advanceOneCue(state, [second], 100);
    state = advanceOneCue(state, [first], 200);
    state = advanceOneCue(state, [first], 499);
    expect(state.active).toBeUndefined();
    state = advanceOneCue(state, [first], 500);
    expect(advanceOneCue(state, [second], 501).active).toBeUndefined();
    expect(advanceOneCue(state, [], 510).active).toBeUndefined();
  });

  it("settles a blocking issue in 200ms without repeating a stale correction", () => {
    const blocking = cue("lost-person", "blocking");
    let state = advanceOneCue(undefined, [first], 0);
    state = advanceOneCue(state, [first], 300);
    state = advanceOneCue(state, [blocking], 350);
    expect(state.active).toBeUndefined();
    state = advanceOneCue(state, [blocking], 549);
    expect(state.active).toBeUndefined();
    expect(advanceOneCue(state, [blocking], 550).active?.action).toBe(blocking);
  });

  it("does not carry stability across a frame gap or accept an out-of-order sample", () => {
    let state = advanceOneCue(undefined, [first], 0);
    state = advanceOneCue(state, [first], 300);
    expect(advanceOneCue(state, [second], 299)).toBe(state);
    expect(advanceOneCue(state, [first], 800).active).toBeUndefined();
  });
});
