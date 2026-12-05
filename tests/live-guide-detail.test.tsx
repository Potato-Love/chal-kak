import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PoseSkeleton } from "../src/features/camera/components/pose-skeleton";
import { subjectComposition } from "../src/features/composition/composition-matcher";
import { evaluateLiveMatch } from "../src/features/guidance/live-match";
import { buildGuidanceCandidates, endpointMovement, poseCues, type GuidanceAction } from "../src/features/guidance/guidance-engine";
import { advanceOneCue, type OneCueState } from "../src/features/guidance/one-cue-controller";
import { poseHeadYawCorrection } from "../src/features/orientation/orientation-analyzer";
import type { Landmark, PoseData } from "../src/types/pose";
import type { ReferenceData } from "../src/types/reference";

const frame = { width: 300, height: 400 };
const point = (x: number, y: number, visibility = .95): Landmark => ({ x, y, visibility, presence: .98 });

function arm(): PoseData {
  const landmarks: Landmark[] = [];
  landmarks[11] = point(.35, .25);
  landmarks[13] = point(.5, .43);
  landmarks[15] = point(.68, .49);
  return { frame, landmarks };
}

function reference(pose = arm()): ReferenceData {
  return {
    id: "arm", analysisVersion: "test", pose,
    composition: subjectComposition(pose.landmarks, [11, 13, 15], true)!,
    scope: { kind: "single-limb", joints: [11, 13, 15], anchors: [11, 13, 15],
      angles: ["leftElbow"], segments: ["leftUpperArm", "leftForearm"] },
  };
}

describe("live pose guide detail", () => {
  it("retains measured segments for display when the required pose is unavailable", () => {
    const target = reference();
    const current = arm();
    (current.landmarks as Landmark[])[15] = point(.68, .49, .1);
    const live = evaluateLiveMatch(target, current, "pose");
    expect(live.poseAssessment.status).toBe("unavailable");
    expect(live.autoShootMatch).toBe(false);
    expect(live.poseParts?.segmentErrors).toEqual({ leftUpperArm: 0 });
    const svg = renderToStaticMarkup(<svg><PoseSkeleton body={live} /></svg>);
    expect(svg).toContain('data-body-part="leftUpperArm" data-part-status="matched"');
    expect(svg).toContain('data-body-part="leftForearm" data-part-status="unavailable"');
    expect(svg).toContain('data-body-part="leftElbow" data-part-status="unavailable"');
    expect(svg).not.toContain('data-body-part="rightElbow"');
  });

  it("shows a matching joint with separately mismatching segments", () => {
    const target = reference();
    const center = target.pose.landmarks[13];
    const current = {
      frame, landmarks: target.pose.landmarks.map(p => point(
        center.x - (p.y - center.y) * frame.height / frame.width,
        center.y + (p.x - center.x) * frame.width / frame.height)),
    };
    const live = evaluateLiveMatch(target, current, "pose");
    const svg = renderToStaticMarkup(<svg><PoseSkeleton body={live} /></svg>);
    expect(svg).toContain('data-body-part="leftElbow" data-part-status="matched"');
    expect(svg).toContain('data-body-part="leftForearm" data-part-status="not-matched"');
    expect(live.autoShootMatch).toBe(false);
  });

  it("classifies endpoint diagonals and reflects only the horizontal component", () => {
    expect(endpointMovement({ x: 0, y: 0 }, { x: 1, y: -1 }, false)).toEqual({ direction: "up-right", opposite: "down-left" });
    expect(endpointMovement({ x: 0, y: 0 }, { x: 1, y: -1 }, true)).toEqual({ direction: "up-left", opposite: "down-right" });
    expect(endpointMovement({ x: 0, y: 0 }, { x: .1, y: 1 }, true).direction).toBe("down");
  });

  it("keeps a measured same-limb segment available exclusively when a related joint stalls", () => {
    const target = reference();
    const current = arm();
    (current.landmarks as Landmark[])[15] = point(.26, .55);
    const match = evaluateLiveMatch(target, current, "pose");
    const candidates = buildGuidanceCandidates({
      pose: current, match, mode: "pose", mirror: false, requireFraming: false, includeAlternatives: true,
      orientation: { torso: "unavailable", head: "unavailable" },
    });
    expect(candidates[0].visual).toMatchObject({ kind: "joint", deltaDegrees: expect.any(Number) });
    expect(candidates[1]).toMatchObject({ visual: { kind: "segment", targetDirection: expect.anything() }, retryFor: [candidates[0].key] });
  });

  it("uses the thigh movement for an agreeing 2D hip measurement only with a stable torso", () => {
    const measured = { targetDegrees: 70, currentDegrees: 110, deltaDegrees: -40, currentSweepDegrees: 110, confidence: .95 };
    const match = {
      poseAssessment: { status: "available" as const, result: { matched: false, jointErrors: { leftHip: 40 }, measurements: {
        joints: { leftHip: measured }, segments: { leftThigh: { ...measured,
          currentDirection: { x: .5, y: .866 }, targetDirection: { x: .94, y: .34 } } },
      } } },
    };
    const angle = { status: "matched", tolerance: 7, evidence: "image-torso-axis" } as const;
    expect(poseCues(match, false)[0].visual?.kind).toBe("joint");
    expect(poseCues(match, false, { torso: { yaw: angle, lean: angle, shoulderTilt: angle } })[0]).toMatchObject({
      visual: { kind: "segment", joints: [23, 25], direction: "up-right" }, text: expect.stringContaining("왼쪽 무릎"),
    });
  });

  it("can use nose and ears for a guarded mirrored Body yaw cue", () => {
    const a: Landmark[] = [];
    a[0] = point(.62, .29); a[7] = point(.65,.26); a[8] = point(.35, .26);
    const b = [...a];
    b[0] = point(.45, .29);
    expect(poseHeadYawCorrection({ frame, landmarks: a }, { frame, landmarks: b }, false)).toBe("right");
    expect(poseHeadYawCorrection({ frame, landmarks: a }, { frame, landmarks: b }, true)).toBe("left");
    b[7] = point(.65, .26, .2);
    expect(poseHeadYawCorrection({ frame, landmarks: a }, { frame, landmarks: b }, false)).toBeUndefined();
  });
});

function candidate(key: string, current: number, at: number, extra?: Partial<GuidanceAction>): GuidanceAction {
  return { key, priority: "direction", actor: "subject", text: key, observedAt: at,
    evidence: { space: "camera-3d", unit: "torso-length", current, normalizedError: Math.abs(current) / .22 }, ...extra };
}

describe("guidance continuity", () => {
  it("retains depth through successive valid movement beyond the initial drift, then resets on a jump", () => {
    const depth = (value: number, at: number) => candidate("depth", value, at, {
      advisory: true, visual: { kind: "depth", joint: 15, direction: "toward" },
    });
    let state: OneCueState | undefined;
    for (let at = 0; at <= 800; at += 200) state = advanceOneCue(state, [depth(.48, at)], at);
    expect(state?.active?.action.key).toBe("depth");
    for (const [i, value] of [.43, .38, .33, .29, .245].entries()) {
      state = advanceOneCue(state, [depth(value, 1000 + i * 200)], 1000 + i * 200);
      expect(state.eligible).toBe(true);
    }
    state = advanceOneCue(state, [depth(.47, 2000)], 2000);
    expect(state.eligible).toBe(false);
    expect(state.pending?.since).toBe(2000);
    expect(advanceOneCue(state, [], 2200).eligible).toBe(false);
  });

  it("retains a related alternative while the valid primary tier changes ranks", () => {
    let state: OneCueState | undefined;
    for (let time = 0; time <= 4_800; time += 200) {
      const horizontal = candidate("horizontal", .48, time, { priority: "composition", correctionGroup: "composition" });
      const vertical = candidate("vertical", .29, time, { priority: "composition", correctionGroup: "composition" });
      const torso = candidate("yaw", .60, time, { advisory: true, retryFor: ["horizontal"] });
      state = advanceOneCue(state, time < 4_000 ? [horizontal, vertical, torso] : [vertical, horizontal, torso], time);
      if (time >= 4_000) expect(state.active?.action.key).toBe("yaw");
    }
    const blocking = candidate("lost-face", .75, 5_000, { priority: "blocking" });
    expect(advanceOneCue(state, [blocking], 5_000).eligible).toBe(false);
  });

  it("uses a cross-domain alternative after a stall, then restores primary without cycling", () => {
    let state: OneCueState | undefined;
    const keys: string[] = [];
    for (let time = 0; time <= 18_000; time += 200) {
      const composition = candidate("frame-right", .48, time, { priority: "composition", correctionGroup: "composition" });
      const torso = candidate("torso-yaw", .60, time, { advisory: true, correctionGroup: "torso", retryFor: ["frame-right"] });
      const unrelated = candidate("unrelated", .75, time, { retryFor: ["other"] });
      state = advanceOneCue(state, [composition, unrelated, torso], time);
      const key = state.active?.action.key;
      if (key && keys.at(-1) !== key) keys.push(key);
    }
    expect(keys).toEqual(["frame-right", "torso-yaw", "frame-right"]);
  });
});
