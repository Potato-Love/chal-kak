import { afterEach, describe, expect, it, vi } from "vitest";
import { advanceAutoShoot } from "../src/features/capture/auto-shoot";
import { capturePhoto } from "../src/features/capture/capture-controller";
import { diagnoseCapture } from "../src/features/capture/post-capture-diagnosis";
import {
  adaptiveCapturePolicy, buildAdaptiveGuidance, evaluateAdaptiveMatch, observeEyeCue, stableAdaptiveFrame,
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
    ["pitchProxy", 0.32, "들어", "들어"],
    ["rollDegrees", 12, "왼쪽", "오른쪽"],
  ] as const)("records signed %s error and uses screen coordinates for cues", (axis, value, plain, mirrored) => {
    const selection = select();
    const analysis = { face: { ...face, direction: { ...face.direction, [axis]: value } } };
    const match = evaluateAdaptiveMatch(selection, analysis);
    expect(match.axes[axis]).toMatchObject({ current: value, error: expect.closeTo(face.direction[axis]! - value), status: "not-matched" });
    expect(match.autoShootMatch).toBe(false);
    expect(buildAdaptiveGuidance(selection, analysis, match, false, true, false)[0].text).toContain(plain);
    expect(buildAdaptiveGuidance(selection, analysis, match, true, true, false)[0].text).toContain(mirrored);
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

function camera(selection: ReferenceSelection, observations: readonly (FrameAnalysis | undefined)[]) {
  const video = { readyState: 2, videoWidth: frame.width, videoHeight: frame.height, currentTime: 0 };
  const canvas = { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }) };
  const drawOutput = vi.fn();
  const jpeg = new Blob(["jpeg"], { type: "image/jpeg" });
  const encode = vi.fn((callback: BlobCallback) => callback(jpeg));
  const output = { width: 0, height: 0, toBlob: encode, getContext: () => ({ drawImage: drawOutput }) };
  vi.stubGlobal("document", { hidden: false, createElement: vi.fn().mockReturnValueOnce(canvas).mockReturnValueOnce(output) });
  const analyzeFrame = vi.fn().mockImplementation(() => observations[Math.min(analyzeFrame.mock.calls.length - 1, observations.length - 1)]);
  const controller = new AbortController();
  const result = capturePhoto({
    video: video as HTMLVideoElement, selection, signal: controller.signal, capturedAtMs: 1000, mirror: false,
    analyze: () => undefined, analyzeFrame, acceptAnalysis: match => match.autoShootMatch,
  });
  return { result, video, encode, analyzeFrame, canvas, drawOutput, controller };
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
