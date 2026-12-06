import { describe, expect, it } from "vitest";
import { createFaceModelRecovery } from "../src/features/camera/face-model-recovery";
import { advanceAutoShoot, isPoseStable, type StableWindow } from "../src/features/capture/auto-shoot";
import { diagnoseCapture } from "../src/features/capture/post-capture-diagnosis";
import { bodyScaleCorrection, corroboratedScale } from "../src/features/composition/scale-guidance";
import { guideFrame, subjectComposition } from "../src/features/composition/composition-matcher";
import { adaptiveAutoSample, evaluateAdaptiveMatch, observeEyeCue, sustainedEyeIssue } from "../src/features/guidance/adaptive-match";
import { torsoCues } from "../src/features/guidance/guidance-engine";
import { decomposeFaceMatrix } from "../src/features/orientation/face-matrix-experiment";
import { compareTorso } from "../src/features/orientation/orientation-analyzer";
import { analyzeBody3D } from "../src/features/pose/body-local-3d-comparator";
import { matchPose } from "../src/features/pose/pose-matcher";
import { validateReference } from "../src/features/reference/reference-validator";
import type { Landmark, PoseData } from "../src/types/pose";
import type { ReferenceScope } from "../src/types/reference";

const limb: ReferenceScope = {
  kind: "single-limb", angles: ["leftElbow"], segments: ["leftUpperArm", "leftForearm"],
  joints: [11, 13, 15], anchors: [11, 13, 15], strictJoints: [11, 13, 15],
};
const upper: ReferenceScope = {
  kind: "partial", angles: ["leftElbow"], segments: ["leftUpperArm", "leftForearm"],
  joints: [11, 12, 13, 15], anchors: [11, 12, 13, 15],
};

function body(): PoseData {
  const points: Landmark[] = [];
  const world: Landmark[] = [];
  for (const [index, x, y] of [
    [11, 0.65, 0.24], [12, 0.35, 0.24], [13, 0.72, 0.40], [14, 0.28, 0.40],
    [15, 0.80, 0.50], [16, 0.20, 0.50], [23, 0.62, 0.51], [24, 0.38, 0.51],
    [25, 0.63, 0.72], [26, 0.37, 0.72], [27, 0.66, 0.88], [28, 0.34, 0.88],
  ]) {
    points[index] = { x, y, visibility: 0.98, presence: 0.98 };
    world[index] = { x: x - 0.5, y: y - 0.51, z: 0, visibility: 0.98 };
  }
  return { frame: guideFrame, landmarks: points, worldLandmarks: world };
}

const change = (pose: PoseData, fn: (point: Landmark, index: number) => Landmark): PoseData =>
  ({ ...pose, landmarks: pose.landmarks.map(fn) });

describe("torso direction evidence and cues", () => {
  it("uses frame aspect for independent lean and tilt and mirrors only screen instructions", () => {
    const target = body();
    const current = change(target, (point, i) => i === 11 || i === 12 ? { ...point, x: point.x - 0.09 } : point);
    const torso = compareTorso(target, current);
    expect(torso.lean.error).toBeCloseTo(Math.atan2(27, 108) * 180 / Math.PI);
    expect(torsoCues(torso, false)[0]?.text).toContain("화면 오른쪽");
    expect(torsoCues(torso, true)[0]?.text).toContain("화면 왼쪽");
    const tilted = change(target, (point, i) => i === 11 ? { ...point, y: point.y + 0.07 } : point);
    const tilt = compareTorso(target, tilted, upper);
    expect(tilt).toMatchObject({ yaw: { status: "excluded" }, lean: { status: "excluded" }, shoulderTilt: { status: "not-matched" } });
    expect(torsoCues(tilt, false)[0]?.text).toContain("왼쪽 어깨를 살짝 올려");
    expect(torsoCues(tilt, true)[0]?.text).toContain("왼쪽 어깨를 살짝 올려");
    expect(Object.values(compareTorso(target, tilted, limb)).every(axis => axis.status === "excluded")).toBe(true);
  });

  it("derives anatomical shoulder rotation from signed World yaw and withholds invalid evidence", () => {
    const target = body();
    const yaw = (degrees: number) => {
      const theta = degrees * Math.PI / 180;
      return { ...target, worldLandmarks: target.worldLandmarks?.map(point => ({
        ...point, x: point.x * Math.cos(theta), z: point.x * Math.sin(theta),
      })) };
    };
    const axes = compareTorso(target, yaw(27));
    expect(axes.yaw.error).toBeCloseTo(-27);
    expect(torsoCues(axes, false)[0]?.text).toContain("왼쪽 어깨를 조금 앞으로");
    expect(torsoCues(compareTorso(target, yaw(-27)), true)[0]?.text).toContain("오른쪽 어깨를 조금 앞으로");
    expect(compareTorso(yaw(179), yaw(-179)).yaw.error).toBeCloseTo(-2);
    expect(compareTorso(target, { ...target, worldLandmarks: undefined }).yaw.status).toBe("unavailable");
  });
});

describe("distance and projected geometry", () => {
  function scale(pose: PoseData) {
    const bounds = subjectComposition(pose.landmarks)!;
    return bodyScaleCorrection(body().landmarks, pose.landmarks, subjectComposition(body().landmarks)!, bounds);
  }
  it("requires consistent scale and rejects shape changes at the same distance", () => {
    const original = body();
    expect(scale(change(original, point => ({ ...point, x: 0.5 + (point.x - 0.5) * 0.72, y: 0.5 + (point.y - 0.5) * 0.72 })))).toBeGreaterThan(0);
    expect(scale(change(original, (point, i) => i >= 25 ? { ...point, y: 0.55 + (point.y - 0.55) / 3 } : point))).toBeUndefined();
    expect(scale(change(original, (point, i) => [13, 14, 15, 16].includes(i) ? { ...point, x: 0.5 + (point.x - 0.5) * 1.45 } : point))).toBeUndefined();
    expect(scale(change(original, (point, i) => [11, 12, 23, 24].includes(i) ? { ...point, x: 0.5 + (point.x - 0.5) / 2 } : point))).toBeUndefined();
    expect(corroboratedScale({ width: 0.4, height: 0.4, eyes: 0.15 }, { width: 0.25, height: 0.4, eyes: 0.15 })).toBeUndefined();
  });

  it("uses both segments of a single limb without requiring a torso", () => {
    const original = body();
    const reduced = change(original, point => ({ ...point, x: 0.5 + (point.x - 0.5) * 0.65, y: 0.5 + (point.y - 0.5) * 0.65 }));
    const torsoFree = bodyScaleCorrection(original.landmarks, reduced.landmarks,
      subjectComposition(original.landmarks, limb.anchors)!, subjectComposition(reduced.landmarks, limb.anchors)!, limb);
    expect(torsoFree).toBeGreaterThan(0);
  });

  it("keeps unusable required geometry unavailable and blocks unstable projected directions", () => {
    const initial = body();
    const small = change(initial, (point, i) => i === 15 ? { ...point, x: 0.7201, y: 0.4001 } : point);
    expect(matchPose(initial, small, limb).status).toBe("unavailable");
    expect(validateReference("small", "test", guideFrame, [small.landmarks])).toMatchObject({ ok: true });
    const validated = validateReference("small", "test", guideFrame, [small.landmarks]);
    if (validated.ok) expect(validated.reference.scope?.segments).not.toContain("leftForearm");
    const short = change(initial, (point, i) => i === 15 ? { ...point, x: 0.734, y: 0.4 } : point);
    const rotated = change(short, (point, i) => i === 15 ? { ...point, x: 0.721, y: 0.411 } : point);
    expect(isPoseStable(short, rotated, limb.joints, limb.segments)).toBe(false);
  });
});

describe("eye gate and advisory diagnostics", () => {
  const mismatch = { eyes: "not-matched", currentEyes: "wink" } as ReturnType<typeof evaluateAdaptiveMatch>;
  const correct = { eyes: "matched", currentEyes: "closed" } as ReturnType<typeof evaluateAdaptiveMatch>;
  const ready = { autoShootMatch: true, settings: { direction: false, eyes: true } };

  it("allows a brief blink, blocks a sustained wink before a new countdown and cancels an active countdown", () => {
    let observation: ReturnType<typeof observeEyeCue>;
    let window: StableWindow<string> | null = null;
    let countdown: number | null = null;
    function run(times: number[], issue?: typeof mismatch) {
      for (const at of times) {
        observation = observeEyeCue(observation, issue ?? correct, at);
        const action = adaptiveAutoSample(ready.settings, sustainedEyeIssue(observation) ? "eyes" : "acceptable", at);
        const step = advanceAutoShoot(window, action === "reset" ? undefined : "pose", at, () => true);
        window = step.window;
        countdown = step.countdown;
        expect(step.shouldCapture).toBe(false);
      }
    }
    run([0, 180, 360, 540, 720, 900, 1080], mismatch);
    expect(window).toBeNull();
    expect(countdown).toBeNull();
    run([1300, 1480, 1660, 1840, 2020, 2200, 2380]);
    expect(countdown).toBe(2);
    run([2560], mismatch);
    run([2740]);
    expect(countdown).not.toBeNull();
    run([2920, 3100, 3280, 3460, 3640], mismatch);
    expect(countdown).toBeNull();
    expect(adaptiveAutoSample(ready.settings, "acceptable", 500, 500)).toBe("wait");
    expect(adaptiveAutoSample(ready.settings, "near", 500, 500)).toBe("observe");
    expect(adaptiveAutoSample(ready.settings, "matched", undefined)).toBe("wait");
  });

  it("starts a countdown and reaches the shutter on consistently stable acceptable frames", () => {
    let window: StableWindow<string> | null = null;
    for (let at = 0; at <= 3_000; at += 200) {
      const step: ReturnType<typeof advanceAutoShoot<string>> = advanceAutoShoot(window, "pose", at, () => true, "acceptable");
      window = step.window;
      if (at === 1_000) expect(step.countdown).toBe(2);
      expect(step.shouldCapture).toBe(at === 3_000);
    }
    expect(window).toBeNull();
  });

  it("bounds repeated inference faults and resets the budget only after successful inference", () => {
    const recovery = createFaceModelRecovery();
    expect(recovery.retryDelay()).toBeGreaterThan(0);
    recovery.inferred();
    expect(recovery.retryDelay()).toBeGreaterThan(0);
    expect(recovery.retryDelay()).toBeUndefined();
    recovery.inferred();
    recovery.inferred();
    recovery.inferred();
    expect(recovery.retryDelay()).toBeGreaterThan(0);
  });

  it("retains independent 3D joint angles when torso axes cannot be constructed", () => {
    const original = body();
    const collapsed = { ...original, worldLandmarks: original.worldLandmarks?.map((point, i, points) =>
      i === 12 ? { ...points[11] } : point) };
    const result = analyzeBody3D(original, collapsed);
    expect(result.joints.leftElbow.status).toBe("matched");
    expect(result.segments).toEqual({});
    expect(result.cameraDepth).toEqual({});
  });

  it("computes signed 3D joint and depth diagnostics without changing the frozen 2D result", () => {
    const original = body();
    const changed = { ...original, worldLandmarks: original.worldLandmarks?.map((point, i) =>
      i === 15 ? { ...point, z: 0.3 } : point) };
    const partial = analyzeBody3D(original, changed, limb);
    expect(partial.joints.leftElbow.errorDegrees).toBeGreaterThan(18);
    expect(partial.segments).toEqual({});
    expect(partial.cameraDepth).toEqual({});
    const spatial = analyzeBody3D(original, changed);
    expect(spatial.segments.leftForearm.errorDegrees).toBeGreaterThan(24);
    expect(spatial.cameraDepth.leftWrist.current).toBeGreaterThan(0);
    expect(spatial.cameraDepth.leftWrist.error).toBeLessThan(0);
    expect(matchPose(original, changed).status).toBe("available");
    const scope = validateReference("test", "test", original.frame, [original.landmarks], [original.worldLandmarks!]);
    if (!scope.ok) throw new Error(scope.message);
    expect(evaluateAdaptiveMatch({ reference: scope.reference, selectedAtMs: 0, mode: "pose" }, { pose: changed }).autoShootMatch).toBe(true);
    expect(diagnoseCapture({
      referenceId: "test", capturedAtMs: 0, status: "matched", mode: "pose",
      pose: { status: "available", result: { matched: true, jointErrors: {} } },
      diagnostics: { spatial, torso: "unavailable", head: "unavailable", bodyLocal3D: spatial.status, sharpness: "clear", eyes: "unavailable" },
    }).pose).toBe("일치");
  });
});

describe("experiment matrix decomposition", () => {
  it.each(["row-major", "column-major"] as const)("decodes camera-axis rotations from %s affine storage", layout => {
    const angle = Math.PI / 8;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const matrices = [
      { key: "pitchDegrees", values: [1, 0, 0, 2, 0, c, -s, 3, 0, s, c, -45, 0, 0, 0, 1] },
      { key: "yawDegrees", values: [c, 0, s, 2, 0, 1, 0, 3, -s, 0, c, -45, 0, 0, 0, 1] },
      { key: "rollDegrees", values: [c, -s, 0, 2, s, c, 0, 3, 0, 0, 1, -45, 0, 0, 0, 1] },
    ];
    for (const { key, values } of matrices) {
      const data = layout === "row-major" ? values : values.map((_, i) => values[(i % 4) * 4 + Math.floor(i / 4)]);
      expect(decomposeFaceMatrix({ rows: 4, columns: 4, data })).toMatchObject({ layout, [key]: expect.closeTo(22.5) });
    }
  });

  it("decodes combined Z-Y-X rotations with independent units", () => {
    const [pitch, yaw, roll] = [26, -15, 32].map(value => value * Math.PI / 180);
    const [cx, cy, cz] = [pitch, yaw, roll].map(Math.cos);
    const [sx, sy, sz] = [pitch, yaw, roll].map(Math.sin);
    const data = [
      cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx, 5,
      sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx, 3,
      -sy, cy * sx, cy * cx, -55,
      0, 0, 0, 1,
    ];
    expect(decomposeFaceMatrix({ rows: 4, columns: 4, data })).toMatchObject({
      pitchDegrees: expect.closeTo(26), yawDegrees: expect.closeTo(-15), rollDegrees: expect.closeTo(32),
    });
  });

  it("rejects an ambiguous layout, shear and reflection", () => {
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    for (const data of [identity, [-1, 0, 0, 2, ...identity.slice(4)], [1, 0.2, 0, 2, ...identity.slice(4)]]) {
      expect(decomposeFaceMatrix({ rows: 4, columns: 4, data })).toBeUndefined();
    }
  });
});
