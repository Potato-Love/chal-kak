import { afterEach, describe, expect, it, vi } from "vitest";
import { advanceAutoShoot } from "../src/features/capture/auto-shoot";
import { capturePhoto } from "../src/features/capture/capture-controller";
import { diagnoseCapture } from "../src/features/capture/post-capture-diagnosis";
import {
  adaptiveCapturePolicy, autoFrameAlignment, buildAdaptiveGuidance, evaluateAdaptiveMatch, observeEyeCue, stableAdaptiveFrame,
} from "../src/features/guidance/adaptive-match";
import { validateAdaptiveReference } from "../src/features/reference/adaptive-reference";
import { createCaptureSession, reduceCaptureSession } from "../src/features/session/capture-session";
import type { FaceSample } from "../src/types/face";
import type { Landmark } from "../src/types/pose";
import type { FrameAnalysis, ReferenceSelection } from "../src/types/reference";

const frame = { width: 360, height: 480 };
const bounds = { left: 0.25, right: 0.75, top: 0.15, bottom: 0.70 };
const face: FaceSample = {
  frame, composition: {
    bounds, width: 0.5, height: 0.55, centerX: 0.5, centerY: 0.425,
    margins: { left: 0.25, right: 0.25, top: 0.15, bottom: 0.30 },
  },
  direction: { yawProxy: 0, pitchProxy: 0.20, rollDegrees: 0 },
  nose: { x: 0.5, y: 0.43 }, eyeLine: [{ x: 0.36, y: 0.34 }, { x: 0.64, y: 0.34 }],
  eyeSpan: 0.168, eyes: "closed",
};
const posePoints: Landmark[] = [];
for (const [index, x, y] of [[0, 0.5, 0.43], [2, 0.37, 0.34], [5, 0.63, 0.34],
  [11, 0.35, 0.66], [13, 0.50, 0.8], [15, 0.75, 0.91]]) {
  posePoints[index] = { x, y, visibility: 0.95 };
}
const pose = { frame, landmarks: posePoints };

function select(poses: Landmark[][] = [], sample = face): ReferenceSelection {
  const result = validateAdaptiveReference("face", "test", frame, poses, [], { count: 1, sample });
  if (!result.ok) throw new Error(result.message);
  return { reference: result.reference, mode: "pose", selectedAtMs: 0 };
}

describe("adaptive reference validation", () => {
  it("accepts independent face-only and a weak pose with no reliable subject evidence", () => {
    for (const poses of [[], [[{ x: 0.8, y: 0.8, visibility: 0.1 }]]]) {
      expect(select(poses).reference.kind).toBe("face-only");
    }
    expect(select([], { ...face, eyes: "unknown" }).reference.kind).toBe("face-only");
  });

  it("keeps body coverage and admits only supported axes on a related Hybrid face", () => {
    const partialFace = { ...face, direction: { rollDegrees: 0 } };
    const hybrid = select([posePoints], partialFace);
    expect(hybrid.reference).toMatchObject({ kind: "hybrid", scope: { kind: "single-limb" } });
    expect(evaluateAdaptiveMatch(hybrid, { pose, face: partialFace }).axes).toEqual({
      rollDegrees: expect.objectContaining({ status: "matched" }),
    });
    expect(validateAdaptiveReference("arm", "test", frame, [posePoints], [], { count: 0 }))
      .toMatchObject({ ok: true, reference: { kind: "body", scope: { kind: "single-limb" } } });
  });

  it("rejects eyes-only, insufficient directions, multiple detections and displaced subjects", () => {
    for (const direction of [{}, { yawProxy: 0, rollDegrees: 0 }]) {
      expect(validateAdaptiveReference("face", "test", frame, [], [], { count: 1, sample: { ...face, direction } }))
        .toMatchObject({ ok: false, reason: "faceCoverage" });
    }
    expect(validateAdaptiveReference("face", "test", frame, [posePoints, posePoints], [], { count: 1, sample: face }))
      .toMatchObject({ ok: false, reason: "multiplePeople" });
    expect(validateAdaptiveReference("face", "test", frame, [], [], { count: 2 }))
      .toMatchObject({ ok: false, reason: "multiplePeople" });
    expect(validateAdaptiveReference("face", "test", frame, [[{ x: 0.95, y: 0.91 }]], [], { count: 1, sample: face }))
      .toMatchObject({ ok: false, reason: "differentSubjects" });
  });
});

describe("adaptive comparison and cues", () => {
  it.each([
    ["yawProxy", -0.13, "오른쪽", "왼쪽"],
    ["pitchProxy", 0.34, "들어", "들어"],
    ["rollDegrees", 18, "왼쪽", "오른쪽"],
  ] as const)("records signed %s error and uses screen coordinates for cues", (axis, value, plain, mirrored) => {
    const selection = select();
    const analysis = { face: { ...face, direction: { ...face.direction, [axis]: value } } };
    const match = evaluateAdaptiveMatch(selection, analysis);
    expect(match.axes[axis]).toMatchObject({ current: value, error: expect.closeTo(face.direction[axis]! - value), status: "not-matched" });
    expect(match.autoShootMatch).toBe(false);
    expect(buildAdaptiveGuidance(selection, analysis, match, false, true, false)[0].text).toContain(plain);
    expect(buildAdaptiveGuidance(selection, analysis, match, true, true, false)[0].text).toContain(mirrored);
  });

  it.each([
    ["yawProxy", .085, .095, .096, .032],
    ["pitchProxy", .10, .11, .111, .039],
    ["rollDegrees", 13, 15, 15.1, 4.5],
  ] as const)("separates exact and capture-ready %s without loosening movement", (axis, exact, within, beyond, movement) => {
    const selection = select();
    const offset = (delta: number) => ({ face: { ...face,
      direction: { ...face.direction, [axis]: face.direction[axis]! + delta } } });
    const classify = (delta: number) => autoFrameAlignment(selection, evaluateAdaptiveMatch(selection, offset(delta)));
    expect(classify(exact)).toBe("matched");
    expect(classify(within)).toBe("acceptable");
    expect(classify(beyond)).toBe("near");
    expect(stableAdaptiveFrame(selection, { face }, offset(movement))).toBe(false);
    expect(evaluateAdaptiveMatch(selection, { ...offset(within), multipleSubjects: true }).autoShootMatch).toBe(false);
  });

  it.each([
    ["left", .055, .06, .061], ["right", .055, .06, .061],
    ["top", .05, .055, .056], ["bottom", .05, .055, .056],
  ] as const)("uses the inclusive %s edge limit for both alignment tiers", (edge, newlyAllowed, atLimit, beyond) => {
    const selection = select();
    const composition = { ...selection, mode: "full-composition" as const };
    const offset = (delta: number, rollDegrees = 0) => ({ face: {
      ...face, direction: { ...face.direction, rollDegrees },
      composition: { ...face.composition, bounds: { ...bounds, [edge]: bounds[edge] + delta } },
    } });
    for (const delta of [newlyAllowed, atLimit]) {
      expect(autoFrameAlignment(composition, evaluateAdaptiveMatch(composition, offset(delta)))).toBe("matched");
      expect(autoFrameAlignment(composition, evaluateAdaptiveMatch(composition, offset(delta, 14)))).toBe("acceptable");
    }
    expect(evaluateAdaptiveMatch(composition, offset(beyond))).toMatchObject({ composition: "not-matched", autoShootMatch: false });
    expect(autoFrameAlignment(composition, evaluateAdaptiveMatch(composition, offset(beyond, 14)))).toBe("near");
    expect(autoFrameAlignment(selection, evaluateAdaptiveMatch(selection, offset(beyond, 14)))).toBe("acceptable");
  });

  it("keeps framing and eye comparison independent of the pose-mode core condition", () => {
    const selection = select();
    const differentlyFramed = { ...face, eyes: "open" as const, composition: {
      ...face.composition, bounds: { ...bounds, right: 0.60 }, centerX: 0.425, width: 0.35,
    } };
    const pose = evaluateAdaptiveMatch(selection, { face: differentlyFramed });
    expect(pose).toMatchObject({ autoShootMatch: true, eyes: "not-matched" });
    expect(evaluateAdaptiveMatch({ ...selection, mode: "full-composition" }, { face: differentlyFramed }))
      .toMatchObject({ composition: "not-matched", autoShootMatch: false });
    expect(evaluateAdaptiveMatch(selection, { face, multipleSubjects: true }).autoShootMatch).toBe(false);
    expect(evaluateAdaptiveMatch({ ...selection, faceSettings: { direction: false, eyes: false } }, {}))
      .toMatchObject({ faceDirection: "unavailable", eyes: "disabled", autoShootMatch: false });
  });

  it("holds Hybrid on missing axes until explicitly disabled and preserves body guidance priority", () => {
    const selection = select([posePoints]);
    const missingFace = evaluateAdaptiveMatch(selection, { pose });
    expect(missingFace.autoShootMatch).toBe(false);
    expect(buildAdaptiveGuidance(selection, { pose }, missingFace, false, true, false)[0].key).toBe("face:visibility");
    const disabled = { ...selection, faceSettings: { direction: false, eyes: true } };
    expect(evaluateAdaptiveMatch(disabled, { pose })).toMatchObject({ autoShootMatch: true, faceDirection: "disabled", eyes: "unavailable" });
    const alteredLandmarks = [...pose.landmarks];
    alteredLandmarks[15] = { x: 0.43, y: 0.95, visibility: 0.95 };
    const analysis = { pose: { ...pose, landmarks: alteredLandmarks }, face: { ...face, direction: { ...face.direction, yawProxy: 0.12 } } };
    const match = evaluateAdaptiveMatch(selection, analysis);
    expect(buildAdaptiveGuidance(selection, analysis, match, false, true, true)[0].priority).toBe("pose");
    const noFace = { pose: analysis.pose };
    const missing = evaluateAdaptiveMatch(selection, noFace);
    expect(missing.autoShootMatch).toBe(false);
    expect(buildAdaptiveGuidance(selection, noFace, missing, false, true, true)[0].priority).toBe("pose");
  });

  it.each([["open", "떠"], ["closed", "감아"]] as const)("corrects a current wink when the reference eyes are %s", (eyes, verb) => {
    const selection = select([], { ...face, eyes });
    const analysis = { face: { ...face, eyes: "wink" as const } };
    const result = evaluateAdaptiveMatch(selection, analysis);
    expect(buildAdaptiveGuidance(selection, analysis, result, false, false, true)[0].text).toBe(`양쪽 눈을 ${verb} 주세요.`);
  });

  it("suppresses a brief blink, keeps independent closed-eye targets and excludes winks", () => {
    const selection = select();
    const open = { face: { ...face, eyes: "open" as const } };
    const match = evaluateAdaptiveMatch(selection, open);
    const short = observeEyeCue(undefined, match, 100);
    expect(observeEyeCue(short, match, 100)).toBe(short);
    expect(observeEyeCue(short, evaluateAdaptiveMatch(selection, { face }), 250)).toBeUndefined();
    let observation = short;
    for (const time of [300, 500, 700, 900]) observation = observeEyeCue(observation, match, time);
    const sustained = observation!.sampledAt - observation!.since >= adaptiveCapturePolicy.eyeCueHoldMs;
    expect(buildAdaptiveGuidance(selection, open, match, false, false, false)).toEqual([]);
    expect(buildAdaptiveGuidance(selection, open, match, false, false, sustained)[0].text).toBe("양쪽 눈을 감아 주세요.");
    expect(evaluateAdaptiveMatch(select([], { ...face, eyes: "wink" }), open).eyes).toBe("excluded");
  });
});

function camera(selection: ReferenceSelection, observations: readonly (FrameAnalysis | undefined)[], retryPose = false) {
  const video = { readyState: 2, videoWidth: frame.width, videoHeight: frame.height, currentTime: 0 };
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }) };
  const drawOutput = vi.fn();
  const jpeg = new Blob(["jpeg"], { type: "image/jpeg" });
  const encode = vi.fn((callback: BlobCallback) => callback(jpeg));
  const output = { width: 0, height: 0, toBlob: encode, getContext: () => ({ drawImage: drawOutput }) };
  vi.stubGlobal("document", { hidden: false, createElement: vi.fn().mockReturnValueOnce(canvas).mockReturnValueOnce(output) });
  const analyzeFrame = vi.fn().mockImplementation(() => observations[Math.min(analyzeFrame.mock.calls.length - 1, observations.length - 1)]);
  const controller = new AbortController();
  const onRejected = vi.fn();
  const result = capturePhoto({
    video: video as HTMLVideoElement, selection, signal: controller.signal, capturedAtMs: 1000,
    analyze: () => undefined, analyzeFrame, onRejected,
    ...(retryPose ? { shutterCheck: (match: ReturnType<typeof evaluateAdaptiveMatch>) => autoFrameAlignment(selection, match) }
      : { acceptAnalysis: (match: ReturnType<typeof evaluateAdaptiveMatch>) => match.autoShootMatch }),
  });
  return { result, video, encode, analyzeFrame, canvas, drawOutput, controller, onRejected };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("adaptive shutter and session", () => {
  it("rejects a final frame containing a second subject even when a face is matched", async () => {
    const { result, encode } = camera(select(), [{ face, multipleSubjects: true }]);
    await expect(result).resolves.toBeUndefined();
    expect(encode).not.toHaveBeenCalled();
  });

  it("reuses signed face direction advice in Review and excludes Body from Face-only results", () => {
    const selection = select();
    const analysis = { face: { ...face, direction: { ...face.direction, pitchProxy: 0.35 } } };
    const match = evaluateAdaptiveMatch(selection, analysis);
    const outcome = diagnoseCapture({
      referenceId: "test", mode: "pose", capturedAtMs: 0, status: match.status,
      pose: match.poseAssessment,
      face: { kind: "face-only", settings: match.settings, axes: match.axes,
        direction: match.faceDirection, eyes: match.eyes, targetEyes: match.targetEyes, currentEyes: match.currentEyes },
    });
    expect(outcome.pose).toBe("비교 대상 아님");
    expect(outcome.tip).toBe(buildAdaptiveGuidance(selection, analysis, match, false, false, true)[0].text);
  });

  it("checks face movement against the first and previous frame without changing body hold time", () => {
    const selection = select();
    const stable = (a: FrameAnalysis, b: FrameAnalysis) => stableAdaptiveFrame(selection, a, b);
    const before = { face };
    const after = { face: { ...face, eyeSpan: face.eyeSpan * 1.06 } };
    expect(stable(before, after)).toBe(false);
    expect(stable(before, { face: { ...face, direction: { ...face.direction, rollDegrees: 5 } } })).toBe(false);
    let step = advanceAutoShoot(null, before, 0, stable);
    for (let t = 200; t <= 3000; t += 200) step = advanceAutoShoot(step.window, before, t, stable);
    expect(step.shouldCapture).toBe(true);
    expect(advanceAutoShoot(step.window, undefined, 3200, stable).shouldCapture).toBe(false);
  });

  const translatedFace = (x: number): FrameAnalysis => ({ face: {
    ...face, eyeLine: [{ ...face.eyeLine[0], x: face.eyeLine[0].x + x }, { ...face.eyeLine[1], x: face.eyeLine[1].x + x }],
    nose: { ...face.nose!, x: face.nose!.x + x },
    composition: { ...face.composition, centerX: face.composition.centerX + x,
      bounds: { ...bounds, left: bounds.left + x, right: bounds.right + x } },
  } });

  it("accepts about 5% coherent face translation while keeping the stricter 6% limit in composition mode", () => {
    const poseMode = select();
    const composition = { ...poseMode, mode: "full-composition" as const };
    const stable = (a: FrameAnalysis, b: FrameAnalysis, multiplier?: number) => stableAdaptiveFrame(composition, a, b, multiplier);
    const before = translatedFace(0);
    const slightlyMoved = translatedFace(.04);
    const movedFurther = translatedFace(.055);
    expect(stable(before, slightlyMoved)).toBe(true);
    expect(stable(before, movedFurther)).toBe(false);
    expect(stableAdaptiveFrame(poseMode, before, movedFurther)).toBe(true);
    expect(stable(before, { face: { ...slightlyMoved.face!, direction: { ...face.direction, rollDegrees: 5 } } })).toBe(false);
    // Both camera positions are close together, but the latter leaves the target box.
    const outOfFraming = translatedFace(.083);
    expect(stable(slightlyMoved, outOfFraming)).toBe(true);
    expect(autoFrameAlignment(composition, evaluateAdaptiveMatch(composition, outOfFraming))).toBe("alignment");

    let step = advanceAutoShoot(null, before, 0, stable);
    for (let t = 200; t <= 3000; t += 200) {
      const frame = t >= 1600 ? slightlyMoved : before;
      step = advanceAutoShoot(step.window, frame, t, stable, autoFrameAlignment(composition, evaluateAdaptiveMatch(composition, frame)));
      if (t >= 1000 && t < 3000) expect(step.countdown).not.toBeNull();
    }
    expect(step.shouldCapture).toBe(true);
  });

  it("compensates translation for a scoped body without accepting wrist motion or crop loss", () => {
    const hybrid = select([posePoints]);
    const selection: ReferenceSelection = { ...hybrid, reference: { ...hybrid.reference, kind: "body", face: undefined }, mode: "full-composition" };
    const translatedBody = (x: number, wristOffset = 0): FrameAnalysis => ({ pose: {
      ...pose, landmarks: posePoints.map((point, index) => ({ ...point, x: point.x + x + (index === 15 ? wristOffset : 0) })),
    } });
    const before = translatedBody(0);
    const slightlyMoved = translatedBody(.025);
    expect(autoFrameAlignment(selection, evaluateAdaptiveMatch(selection, slightlyMoved))).toBe("matched");
    expect(stableAdaptiveFrame(selection, before, slightlyMoved)).toBe(true);
    expect(stableAdaptiveFrame(selection, before, translatedBody(.06))).toBe(false);
    expect(stableAdaptiveFrame(selection, before, translatedBody(.025, .06))).toBe(false);
    expect(autoFrameAlignment(selection, evaluateAdaptiveMatch(selection, translatedBody(.025, .24)))).toBe("analysis");
  });

  it("skips near poses and blinking candidates and saves only the later exact frame that matches the eye goal", async () => {
    vi.useFakeTimers();
    const selection = select();
    const near = { face: { ...face, direction: { ...face.direction, yawProxy: 0.11 } } };
    const exact = { face: { ...face, direction: { ...face.direction, yawProxy: 0.025 } } };
    expect(autoFrameAlignment(selection, evaluateAdaptiveMatch(selection, near))).toBe("near");
    expect(evaluateAdaptiveMatch(selection, near).autoShootMatch).toBe(false);
    const run = camera(selection, [near,
      { face: { ...face, eyes: "open", direction: { ...face.direction, yawProxy: 0.081 } } },
      { face: { ...face, eyes: "open", direction: { ...face.direction, yawProxy: 0.052 } } },
      exact], true);
    run.video.currentTime = 0.2;
    await vi.advanceTimersByTimeAsync(110);
    expect(run.encode).not.toHaveBeenCalled();
    run.video.currentTime = 0.4;
    await vi.advanceTimersByTimeAsync(110);
    run.video.currentTime = 0.6;
    await vi.advanceTimersByTimeAsync(110);
    await expect(run.result).resolves.toMatchObject({ snapshot: { status: "matched", face: { eyes: "matched" } } });
    expect(run.encode).toHaveBeenCalledOnce();
  });

  it.each(["timeout", "loss", "large mismatch"] as const)("cannot encode a near frame after %s", async scenario => {
    vi.useFakeTimers();
    const near = { face: { ...face, direction: { ...face.direction, yawProxy: 0.11 } } };
    const bad = scenario === "loss" ? undefined : { face: { ...face, direction: { ...face.direction, yawProxy: 0.13 } } };
    const run = camera(select(), [near, bad], true);
    if (scenario !== "timeout") run.video.currentTime = 0.2;
    await vi.advanceTimersByTimeAsync(adaptiveCapturePolicy.eyeRetryMs + 100);
    await expect(run.result).resolves.toBeUndefined();
    expect(run.onRejected).toHaveBeenCalledWith(scenario === "large mismatch" ? "alignment" : "analysis");
    expect(run.encode).not.toHaveBeenCalled();
  });

  it("rejects large motion between consecutive shutter candidates", async () => {
    vi.useFakeTimers();
    const faceAt = (yawProxy: number) => ({ face: { ...face, direction: { ...face.direction, yawProxy } } });
    const run = camera(select(), [faceAt(0.11), faceAt(-0.055)], true);
    run.video.currentTime = 0.2;
    await vi.advanceTimersByTimeAsync(110);
    await expect(run.result).resolves.toBeUndefined();
    expect(run.onRejected).toHaveBeenCalledWith("movement");
    expect(run.encode).not.toHaveBeenCalled();
  });

  const rollAt = (rollDegrees: number, eyes: FaceSample["eyes"] = "closed") => ({
    face: { ...face, direction: { ...face.direction, rollDegrees }, eyes },
  });

  it("prefers a later exact shutter candidate and preserves its actual error", async () => {
    vi.useFakeTimers();
    const run = camera(select(), [rollAt(15), rollAt(12.5)], true);
    expect(run.encode).not.toHaveBeenCalled();
    run.video.currentTime = 0.2;
    await vi.advanceTimersByTimeAsync(110);
    const result = await run.result;
    expect(result?.snapshot).toMatchObject({ status: "matched", face: { direction: "matched", axes: { rollDegrees: { error: -12.5 } } } });
    expect(result?.snapshot.captureMatch).toBeUndefined();
    expect(run.encode).toHaveBeenCalledOnce();
  });

  it("accepts only the latest fresh acceptable candidate after the 400ms preference window", async () => {
    vi.useFakeTimers();
    const run = camera(select(), [rollAt(15), rollAt(14.8), rollAt(14.6), rollAt(14.4), rollAt(14)], true);
    for (let i = 1; i <= 4; i++) {
      expect(run.encode).not.toHaveBeenCalled();
      run.video.currentTime = 0.2 * i;
      await vi.advanceTimersByTimeAsync(100);
    }
    const result = await run.result;
    expect(result?.snapshot).toMatchObject({ status: "not-matched", captureMatch: "acceptable",
      face: { direction: "not-matched", axes: { rollDegrees: { error: -14 } } } });
    expect(diagnoseCapture(result!.snapshot).details).toContainEqual({ label: "고개 기울기", result: "차이 있음" });
    expect(run.encode).toHaveBeenCalledOnce();
  });

  it.each(["disappears", "blinks", "exits tolerance", "second subject"] as const)(
    "does not fall back to an older acceptable frame when the latest subject %s", async scenario => {
      vi.useFakeTimers();
      const invalid = {
        disappears: undefined,
        blinks: rollAt(14, "open"),
        "exits tolerance": rollAt(15.5),
        "second subject": { ...rollAt(14), multipleSubjects: true },
      }[scenario];
      const run = camera(select(), [rollAt(14), rollAt(14.2), rollAt(14.4), rollAt(14.6), invalid], true);
      for (let i = 1; i <= 4; i++) {
        run.video.currentTime = 0.2 * i;
        await vi.advanceTimersByTimeAsync(100);
      }
      await vi.advanceTimersByTimeAsync(500);
      await expect(run.result).resolves.toBeUndefined();
      expect(run.encode).not.toHaveBeenCalled();
    },
  );

  it("keeps the 800ms shutter deadline when the first usable candidate arrives late", async () => {
    vi.useFakeTimers();
    const run = camera(select(), [rollAt(14, "open"), rollAt(14, "open"), rollAt(14, "open"),
      rollAt(14, "open"), rollAt(14, "open"), rollAt(14)], true);
    for (let i = 1; i <= 8; i++) {
      run.video.currentTime = 0.2 * i;
      await vi.advanceTimersByTimeAsync(100);
    }
    await expect(run.result).resolves.toBeUndefined();
    expect(run.encode).not.toHaveBeenCalled();
  });

  it("does not start the 400ms window until the eyes match", async () => {
    vi.useFakeTimers();
    const run = camera(select(), [rollAt(14, "open"), rollAt(14, "open"), rollAt(14)], true);
    for (let i = 1; i <= 6; i++) {
      expect(run.encode).not.toHaveBeenCalled();
      run.video.currentTime = 0.2 * i;
      await vi.advanceTimersByTimeAsync(100);
    }
    await expect(run.result).resolves.toMatchObject({ snapshot: { captureMatch: "acceptable", face: { eyes: "matched" } } });
  });

  it("encodes only the frozen candidate whose eyes match and records the expected closure", async () => {
    vi.useFakeTimers();
    const { result, video, encode, analyzeFrame, canvas, drawOutput } = camera(select(), [
      { face: { ...face, eyes: "open" } }, { face },
    ]);
    expect(encode).not.toHaveBeenCalled();
    video.currentTime = 0.2;
    await vi.advanceTimersByTimeAsync(110);
    const captured = await result;
    expect(analyzeFrame.mock.calls).toEqual([[canvas], [canvas]]);
    expect(drawOutput.mock.calls[0][0]).toBe(canvas);
    expect(encode).toHaveBeenCalledTimes(1);
    expect(captured?.snapshot.face).toMatchObject({ direction: "matched", eyes: "matched", targetEyes: "closed", currentEyes: "closed" });
    expect(diagnoseCapture(captured!.snapshot).tip).toBeUndefined();
  });

  it.each(["loss", "timeout", "abort"] as const)("drops the result on eye-retry %s", async scenario => {
    vi.useFakeTimers();
    const { result, video, encode, controller } = camera(select(), [
      { face: { ...face, eyes: "open" } }, scenario === "loss" ? undefined : { face },
    ]);
    if (scenario === "abort") controller.abort();
    if (scenario === "loss") video.currentTime = 0.2;
    await vi.advanceTimersByTimeAsync(adaptiveCapturePolicy.eyeRetryMs + 100);
    await expect(result).resolves.toBeUndefined();
    expect(encode).not.toHaveBeenCalled();
  });

  it("rejects face anchors outside the actual JPEG crop and rejects stale comparison settings", async () => {
    const selection = select();
    const clipped: FaceSample = {
      ...face, frame: { width: 1920, height: 480 },
      directionAnchors: { yawProxy: [{ x: 0.2, y: 0.45 }] }, eyeLine: [{ x: 0.45, y: 0.34 }, { x: 0.55, y: 0.34 }],
    };
    expect(evaluateAdaptiveMatch(selection, { face: clipped }))
      .toMatchObject({ faceDirection: "unavailable", autoShootMatch: false });
    const { result } = camera(selection, [{ face }]);
    const captured = (await result)!;
    let session = reduceCaptureSession(createCaptureSession(), { type: "select", selection });
    session = reduceCaptureSession(session, { type: "change-face-settings", settings: { direction: false, eyes: false } });
    expect(reduceCaptureSession(session, { type: "capture", attemptId: session.attemptId, result: captured })).toBe(session);
  });
});

describe("framing guidance dependencies", () => {
  const compMode = "full-composition" as const;

  it("corrects a face axis before generic framing and leaves composition required", () => {
    const selection = { ...select(), mode: compMode };
    const narrower = {
      ...face, direction: { ...face.direction, yawProxy: 0.16 },
      composition: { ...face.composition, bounds: { ...bounds, left: 0.4, right: 0.6 } },
    };
    const analysis = { face: narrower };
    const match = evaluateAdaptiveMatch(selection, analysis);
    expect(match).toMatchObject({ composition: "not-matched", autoShootMatch: false });
    expect(buildAdaptiveGuidance(selection, analysis, match, false, true, false)[0].visual?.kind)
      .toBe("face-yaw");
  });

  it("does not hide required Hybrid face recovery behind generic body framing", () => {
    const selection = { ...select([posePoints]), mode: compMode };
    const analysis = { pose };
    const match = evaluateAdaptiveMatch(selection, analysis);
    const body = match.body!;
    const genericBody = { ...body, composition: "not-matched" as const };
    expect(buildAdaptiveGuidance(selection, analysis, { ...match, body: genericBody }, false, true, false)[0].key)
      .toBe("face:visibility");
    expect(match.autoShootMatch).toBe(false);
  });

  it("keeps evidence-backed position and clipped face framing ahead of face-angle guidance", () => {
    const selection = { ...select(), mode: compMode };
    for (const [left, right, key] of [
      [0.35, 0.85, "composition:left"], [0.55, 1.05, "face:frame-edge"],
    ] as const) {
      const displaced = {
        ...face, direction: { ...face.direction, yawProxy: 0.16 },
        composition: { ...face.composition, bounds: { ...bounds, left, right } },
      };
      const analysis = { face: displaced };
      const match = evaluateAdaptiveMatch(selection, analysis);
      expect(buildAdaptiveGuidance(selection, analysis, match, false, true, false)[0].key).toBe(key);
    }
  });
});
