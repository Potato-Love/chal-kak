import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ActiveCorrectionGuide, visibleGlyphAnchor } from "../src/features/camera/components/active-correction-guide";
import { correctionGeometry } from "../src/features/camera/correction-geometry";
import { advanceOneCue, type OneCueState } from "../src/features/guidance/one-cue-controller";
import { buildAdaptiveGuidance, evaluateAdaptiveMatch, faceCues } from "../src/features/guidance/adaptive-match";
import { compositionCues, poseCues, torsoCues } from "../src/features/guidance/guidance-engine";
import { compareTorso } from "../src/features/orientation/orientation-analyzer";
import { validateReference } from "../src/features/reference/reference-validator";
import { subjectComposition, guideFrame } from "../src/features/composition/composition-matcher";
import type { FrameAnalysis, ReferenceSelection } from "../src/types/reference";
import type { Landmark, PoseData } from "../src/types/pose";
import type { FaceAxis, FaceSample } from "../src/types/face";

function pose(): PoseData {
  const landmarks: Landmark[] = [];
  const worldLandmarks: Landmark[] = [];
  for (const [index, x, y] of [
    [11, 0.65, 0.24], [12, 0.35, 0.24], [13, 0.72, 0.40], [14, 0.28, 0.40],
    [15, 0.80, 0.50], [16, 0.20, 0.50], [23, 0.62, 0.51], [24, 0.38, 0.51],
    [25, 0.63, 0.72], [26, 0.37, 0.72], [27, 0.66, 0.88], [28, 0.34, 0.88],
  ]) {
    landmarks[index] = { x, y, visibility: 0.98, presence: 0.98 };
    worldLandmarks[index] = { x: x - 0.5, y: y - 0.51, z: 0, visibility: 0.98 };
  }
  return { frame: guideFrame, landmarks, worldLandmarks };
}

function reference(target = pose()): ReferenceSelection {
  const result = validateReference("pose", "test", guideFrame, [target.landmarks], [target.worldLandmarks!]);
  if (!result.ok) throw new Error(result.message);
  return { reference: result.reference, mode: "pose", selectedAtMs: 0 };
}

const face: FaceSample = {
  frame: guideFrame, direction: { yawProxy: 0, pitchProxy: 0.2, rollDegrees: 0 },
  eyes: "closed", eyeSpan: 0.16, eyeLine: [{ x: 0.4, y: 0.34 }, { x: 0.6, y: 0.34 }],
  nose: { x: 0.5, y: 0.43 },
  composition: subjectComposition([{ x: 0.3, y: 0.2 }, { x: 0.7, y: 0.65 }], [0, 1])!,
};

function ranked(selection: ReferenceSelection, analysis: FrameAnalysis, mirror = false, eyes = false, capture = false) {
  const match = evaluateAdaptiveMatch(selection, analysis);
  return { match, candidates: buildAdaptiveGuidance(selection, analysis, match, mirror, false, eyes, capture) };
}

describe("structured real-time corrections", () => {
  it("keeps the two depth directions independent of mirror and follows a fresh wrist position", () => {
    const original = pose();
    const selection = reference(original);
    for (const [z, direction] of [[0.3, "toward"], [-0.3, "away"]] as const) {
      const displaced = { ...original, worldLandmarks: original.worldLandmarks?.map((point, index) =>
        index === 15 ? { ...point, z } : point) };
      const analysis = { pose: displaced };
      const { match, candidates } = ranked(selection, analysis);
      const [action] = candidates;
      expect(match.autoShootMatch).toBe(true);
      expect(action).toMatchObject({ advisory: true, visual: { kind: "depth", joint: 15, direction } });
      expect(action.text).toContain(direction === "toward" ? "카메라 쪽" : "카메라에서 조금 멀어지게");
      expect(ranked(selection, analysis, true).candidates[0].visual).toEqual(action.visual);
      expect(ranked(selection, analysis, false, false, true).candidates).toEqual([]);
      expect(correctionGeometry(action.visual!, match, false)?.anchor).toEqual({ x: 240, y: 200 });
      expect(correctionGeometry(action.visual!, match, true)?.anchor.x).toBeCloseTo(60);
      const moved = { ...displaced, landmarks: displaced.landmarks.map(point => ({ ...point, x: point.x - 0.03 })) };
      expect(correctionGeometry(action.visual!, evaluateAdaptiveMatch(selection, { pose: moved }), false)?.anchor.x).toBeCloseTo(231);
      const markup = renderToStaticMarkup(<svg><ActiveCorrectionGuide visual={action.visual!}
        geometry={correctionGeometry(action.visual!, match, false)!} advisory /></svg>);
      expect(markup).toContain(`data-direction="${direction}"`);
      expect(markup).toContain('data-advisory="true"');
    }
  });

  it("requires camera-relative corroboration, reliable scope, and satisfied 2D and face conditions", () => {
    const original = pose();
    const selection = reference(original);
    const withDepth = { ...original, worldLandmarks: original.worldLandmarks?.map((point, index) =>
      index === 15 ? { ...point, z: 0.3 } : point) };
    const weak = { ...withDepth, worldLandmarks: withDepth.worldLandmarks?.map((point, index) =>
      index === 15 ? { ...point, visibility: 0.61 } : point) };
    expect(ranked(selection, { pose: weak }).candidates).toEqual([]);
    const shift = { ...original, worldLandmarks: original.worldLandmarks?.map(point => ({ ...point, z: 0.3 })) };
    expect(ranked(selection, { pose: shift }).candidates).toEqual([]);
    const rotated = { ...withDepth, worldLandmarks: withDepth.worldLandmarks?.map(point => ({
      ...point, x: point.x * Math.cos(0.27) - (point.z ?? 0) * Math.sin(0.27),
      z: point.x * Math.sin(0.27) + (point.z ?? 0) * Math.cos(0.27),
    })) };
    expect(ranked(selection, { pose: rotated }).candidates.some(cue => cue.visual?.kind === "depth")).toBe(false);

    const twoD = { ...withDepth, landmarks: withDepth.landmarks.map((point, i) => i === 15 ? { ...point, x: 0.60 } : point) };
    expect(ranked(selection, { pose: twoD }).candidates[0].priority).toBe("pose");

    const hybrid = { ...selection, reference: { ...selection.reference, kind: "hybrid" as const, face } };
    const visible = { ...face, direction: { ...face.direction, yawProxy: 0.14 } };
    expect(ranked(hybrid, { pose: withDepth, face: visible }).candidates[0].visual?.kind).toBe("face-yaw");

    const arm = original.landmarks.map((point, i) => [11, 13, 15].includes(i) ? point : { ...point, visibility: 0 });
    const single = reference({ ...original, landmarks: arm });
    expect(single.reference.scope?.kind).toBe("single-limb");
    expect(ranked(single, { pose: withDepth }).candidates).toEqual([]);
  });

  it("stabilizes one depth cue, rejects drift, and delays reversal", () => {
    const original = pose();
    const selection = reference(original);
    const candidate = (z: number) => ranked(selection, {
      pose: { ...original, worldLandmarks: original.worldLandmarks?.map((point, index) => index === 15 ? { ...point, z } : point) },
    }).candidates;
    let state: OneCueState | undefined;
    for (const [t, z] of [[0, 0.30], [200, 0.35], [400, 0.30], [600, 0.35]]) {
      state = advanceOneCue(state, candidate(z), t);
      expect(state.eligible).toBe(false);
    }
    for (const t of [800, 1000, 1200, 1400]) state = advanceOneCue(state, candidate(0.35), t);
    expect(state?.active?.action.visual).toMatchObject({ direction: "toward" });
    state = advanceOneCue(state, candidate(-0.35), 1600);
    expect(state.eligible).toBe(false);
    for (const t of [1800, 2000, 2200, 2400, 2600]) state = advanceOneCue(state, candidate(-0.35), t);
    expect(state.active?.action.visual).toMatchObject({ direction: "away" });
    state = advanceOneCue(state, [], 2800);
    expect(state.eligible).toBe(false);
    expect(advanceOneCue(state, candidate(-0.35), 2900).eligible).toBe(false);
  });

  it("moves edge glyphs inward while retaining the true connector origin", () => {
    for (const anchor of [{ x: 0, y: 40 }, { x: 300, y: 40 }, { x: 10, y: 0 }, { x: 35, y: 400 }]) {
      const geometry = { anchor, size: 20 };
      const glyph = visibleGlyphAnchor(geometry, 28);
      expect(glyph.x).toBeGreaterThanOrEqual(28);
      expect(glyph.x).toBeLessThanOrEqual(272);
      expect(glyph.y).toBeGreaterThanOrEqual(28);
      expect(glyph.y).toBeLessThanOrEqual(372);
      const markup = renderToStaticMarkup(<svg><ActiveCorrectionGuide visual={{ kind: "depth", joint: 15, direction: "toward" }} geometry={geometry} /></svg>);
      expect(markup).toContain(`data-anchor-x="${anchor.x}"`);
      expect(markup).toContain(`data-anchor-y="${anchor.y}"`);
    }
  });

  it("derives the joint turn while keeping the anatomical target unchanged through reflection", () => {
    const input = { poseAssessment: { status: "available", result: { matched: false, jointErrors: { leftElbow: 30 },
      measurements: { joints: { leftElbow: { deltaDegrees: -30, confidence: 0.95, targetDegrees: 60,
        currentDegrees: 90, currentSweepDegrees: 90 } }, segments: {} } } } } as const;
    expect(poseCues(input, false)[0].visual).toMatchObject({ kind: "joint", joints: [11, 13, 15], motion: "bend", turn: "counterclockwise" });
    expect(poseCues(input, true)[0].visual).toMatchObject({ joints: [11, 13, 15], turn: "clockwise" });
  });

  it("anchors upper-body shoulder correction with both hips outside the analysis", () => {
    const original = pose();
    const front = original.landmarks.map((point, i) => i >= 23 ? { ...point, visibility: 0 } : point);
    const selected = reference({ ...original, landmarks: front });
    const tilted = { ...original, landmarks: front.map((point, i) => i === 11 ? { ...point, y: point.y + 0.09 } : point) };
    const torso = compareTorso(selected.reference.pose, tilted, selected.reference.scope);
    const [action] = torsoCues(torso, false);
    expect(action.visual).toMatchObject({ kind: "shoulder-tilt", shoulder: 11 });
    const geo = correctionGeometry(action.visual!, evaluateAdaptiveMatch(selected, { pose: tilted }), false)!;
    expect(geo.anchor.y).toBeCloseTo(132);
    expect(geo.targetLine?.[0].y).toBeCloseTo(geo.targetLine![1].y);
  });
});

describe("face and camera action semantics", () => {
  it.each<[FaceAxis, number, string, string, string]>([
    ["yawProxy", -0.15, "face-yaw", "right", "left"],
    ["pitchProxy", 0.35, "face-pitch", "up", "up"],
    ["rollDegrees", -20, "face-roll", "clockwise", "counterclockwise"],
  ])("maps %s into an independent mirrored glyph", (axis, value, kind, plain, mirrored) => {
    const selection = { ...reference(), reference: { ...reference().reference, kind: "face-only" as const, face } };
    const frame = { face: { ...face, direction: { ...face.direction, [axis]: value } } };
    const { match, candidates } = ranked(selection, frame);
    expect(candidates[0].visual).toEqual({ kind, direction: plain });
    expect(ranked(selection, frame, true).candidates[0].visual).toEqual({ kind, direction: mirrored });
    expect(correctionGeometry(candidates[0].visual!, match, false)).toBeDefined();
  });

  it("keeps eye and camera actions distinct and only provides eye correction when sustained", () => {
    const selected = { ...reference(), reference: { ...reference().reference, kind: "face-only" as const, face } };
    const analysis = { face: { ...face, eyes: "wink" as const } };
    const match = evaluateAdaptiveMatch(selected, analysis);
    expect(faceCues(match, false, false)).toEqual([]);
    expect(faceCues(match, false, true)[0].visual).toEqual({ kind: "eyes", state: "closed" });
    const cues = compositionCues({
      targetBounds: face.composition, currentBounds: { ...face.composition, centerY: 0.66 },
      composition: "not-matched",
    }, true, 0.13, true);
    expect(cues.map(({ actor, visual }) => ({ actor, visual }))).toEqual([
      { actor: "photographer", visual: { kind: "camera-tilt", direction: "down" } },
      { actor: "photographer", visual: { kind: "camera-distance", direction: "toward" } },
    ]);
    expect(ranked(selected, analysis).candidates.some(cue => cue.priority === "composition")).toBe(false);
  });
});
