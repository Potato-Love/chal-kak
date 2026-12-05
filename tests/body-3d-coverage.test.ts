import { describe, expect, it } from "vitest";
import { diagnoseCapture } from "../src/features/capture/post-capture-diagnosis";
import { guideFrame } from "../src/features/composition/composition-matcher";
import { evaluateAdaptiveMatch } from "../src/features/guidance/adaptive-match";
import { depthCues } from "../src/features/guidance/depth-guidance";
import { compareTorso } from "../src/features/orientation/orientation-analyzer";
import { analyzeBody3D, compareBodyLocal3D } from "../src/features/pose/body-local-3d-comparator";
import { validateReference } from "../src/features/reference/reference-validator";
import type { MatchSnapshot } from "../src/types/capture";
import type { Body3DDiagnostics } from "../src/types/capture-diagnostics";
import type { Landmark, PoseData } from "../src/types/pose";
import type { ReferenceScope } from "../src/types/reference";

function body(): PoseData {
  const landmarks: Landmark[] = [];
  const worldLandmarks: Landmark[] = [];
  for (const [index, x, y] of [
    [11, 0.65, 0.24], [12, 0.35, 0.24], [13, 0.72, 0.40], [14, 0.28, 0.40],
    [15, 0.80, 0.50], [16, 0.20, 0.50], [23, 0.62, 0.51], [24, 0.38, 0.51],
    [25, 0.63, 0.72], [26, 0.37, 0.72], [27, 0.66, 0.88], [28, 0.34, 0.88],
  ]) {
    landmarks[index] = { x, y, visibility: 0.98, presence: 0.98 };
    worldLandmarks[index] = { x: x - 0.5, y: y - 0.51, z: 0, visibility: 0.98, presence: 0.98 };
  }
  return { frame: guideFrame, landmarks, worldLandmarks };
}

function changeWorld(pose: PoseData, index: number, change: Partial<Landmark>): PoseData {
  return {
    ...pose,
    worldLandmarks: pose.worldLandmarks?.map((point, i) => i === index ? { ...point, ...change } : point),
  };
}

const leftArm: ReferenceScope = {
  kind: "single-limb", joints: [11, 13, 15], anchors: [11, 13, 15],
  angles: ["leftElbow"], segments: ["leftUpperArm", "leftForearm"],
};

const partialWithTorso: ReferenceScope = {
  ...leftArm, kind: "partial", joints: [11, 12, 13, 15, 23, 24],
};

const snapshot: MatchSnapshot = {
  referenceId: "3d-coverage", capturedAtMs: 0, status: "matched", mode: "pose",
  pose: { status: "available", result: { matched: true, jointErrors: {} } },
};

function review(spatial?: Body3DDiagnostics) {
  return diagnoseCapture({
    ...snapshot,
    diagnostics: {
      spatial, bodyLocal3D: spatial?.status ?? "matched", torso: "unavailable",
      head: "unavailable", sharpness: "clear", eyes: "unavailable",
    },
  });
}

describe("3D reference and observed coverage", () => {
  it("reports complete matching angles and usable unclassified depth separately", () => {
    const reference = body();
    const result = analyzeBody3D(reference, reference);
    expect(result.status).toBe("matched");
    expect(result.joints.leftElbow.confidence).toBe(0.98);
    expect(result.coverage.joints).toMatchObject({ targetCount: 6, comparedCount: 6, ratio: 1, matchedCount: 6, completeness: "complete" });
    expect(result.coverage.segments).toMatchObject({ targetCount: 8, comparedCount: 8, ratio: 1, matchedCount: 8, completeness: "complete" });
    expect(result.coverage.cameraDepth).toMatchObject({ targetCount: 8, comparedCount: 8, ratio: 1, completeness: "complete" });
    expect(result.coverage.cameraDepth).not.toHaveProperty("matchedCount");
    expect(review(result).details).toContainEqual({ label: "신체 3D 각도 참고", result: "일치" });

    const rotated = {
      ...reference,
      worldLandmarks: reference.worldLandmarks?.map(point => ({ ...point, x: point.z ?? 0, z: -point.x })),
    };
    const withChangedDepth = analyzeBody3D(reference, rotated);
    expect(Math.abs(withChangedDepth.coverage.cameraDepth.largestDifference?.error ?? 0)).toBeGreaterThan(0.8);
    expect(withChangedDepth.status).toBe("matched");
  });

  it("preserves expected parts when present comparisons all agree but a landmark is unusable", () => {
    const reference = body();
    const unavailable = changeWorld(reference, 16, { presence: 0.12 });
    const result = analyzeBody3D(reference, unavailable);
    expect(result.status).toBe("unavailable");
    expect(compareBodyLocal3D(reference, unavailable)).toBe("unavailable");
    expect(result.coverage.joints).toMatchObject({
      targetCount: 6, comparedCount: 5, unavailable: ["rightElbow"], ratio: 5 / 6, matchedCount: 5,
      mismatchedCount: 0, completeness: "partial", status: "unavailable",
    });
    expect(result.coverage.joints.target).toContain("rightElbow");
    expect(result.coverage.segments.unavailable).toEqual(["rightForearm"]);
    expect(result.coverage.cameraDepth.unavailable).toEqual(["rightWrist"]);
    expect(review(result).details).toContainEqual({ label: "신체 3D 각도 참고", result: "일부 부위 비교" });
    expect(review(result).details).toContainEqual({ label: "3D 관절각", result: "5/6 항목 비교 · 일치 5 · 차이 0" });
  });

  it("preserves differences and usable local cues with incomplete coverage and keeps the 2D hard match", () => {
    const reference = body();
    const current = changeWorld(changeWorld(reference, 16, { visibility: 0.12 }), 15, { z: 0.35 });
    const result = analyzeBody3D(reference, current);
    expect(result.status).toBe("not-matched");
    expect(result.coverage.joints).toMatchObject({ completeness: "partial", mismatchedCount: 1 });
    expect(result.coverage.segments.largestDifference?.part).toBe("leftForearm");
    expect(result.coverage.cameraDepth.largestDifference?.part).toBe("leftWrist");
    expect(depthCues(result, compareTorso(reference, current))).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: "depth:leftWrist:toward", advisory: true }),
    ]));
    const weakCorroboration = {
      ...result,
      joints: { ...result.joints, leftElbow: { ...result.joints.leftElbow, confidence: 0.5 } },
      segments: { ...result.segments, leftForearm: { ...result.segments.leftForearm, confidence: 0.5 } },
    };
    expect(depthCues(weakCorroboration, compareTorso(reference, current)).map(cue => cue.key))
      .not.toContain("depth:leftWrist:toward");
    const validation = validateReference("3d-coverage", "test", reference.frame, [reference.landmarks], [reference.worldLandmarks!]);
    expect(validation.ok).toBe(true);
    if (!validation.ok) return;
    expect(evaluateAdaptiveMatch({ reference: validation.reference, mode: "pose", selectedAtMs: 0 }, { pose: current }).autoShootMatch).toBe(true);
    expect(review(result).pose).toBe("일치");
    expect(review(result).details).toContainEqual({ label: "신체 3D 각도 참고", result: "차이 있음 · 일부 부위 비교" });
    expect(review(result).details?.some(detail => detail.label === "3D 참고 차이")).toBe(true);
  });

  it("distinguishes missing subject or torso evidence from out-of-scope targets", () => {
    const reference = body();
    const noSubject = analyzeBody3D(reference, undefined);
    expect(noSubject.coverage.joints).toMatchObject({ targetCount: 6, comparedCount: 0, unavailableCount: 6, completeness: "unavailable" });
    expect(review(noSubject).details).toContainEqual({ label: "신체 3D 각도 참고", result: "분석 불가" });

    const noAxes = analyzeBody3D(reference, changeWorld(reference, 12, { visibility: 0.12 }));
    expect(noAxes.coverage.joints.compared).toContain("leftElbow");
    expect(noAxes.coverage.segments).toMatchObject({ targetCount: 8, comparedCount: 0, completeness: "unavailable" });
    expect(noAxes.coverage.cameraDepth).toMatchObject({ targetCount: 8, comparedCount: 0, completeness: "unavailable" });

    const partial = analyzeBody3D(reference, reference, partialWithTorso);
    expect(partial.coverage.segments.target).toEqual(["leftUpperArm", "leftForearm"]);
    expect(partial.coverage.cameraDepth.target).toEqual(["leftElbow", "leftWrist"]);
    const limb = analyzeBody3D(reference, reference, leftArm);
    expect(limb.status).toBe("matched");
    expect(limb.coverage.joints.target).toEqual(["leftElbow"]);
    expect(limb.coverage.segments).toMatchObject({ completeness: "excluded", excluded: { leftForearm: "scope" } });
    expect(limb.coverage.cameraDepth).toMatchObject({ completeness: "excluded" });
  });

  it("reports excluded targets with unusable reference geometry and reads an old snapshot", () => {
    const reference = body();
    const noTargets = analyzeBody3D({ ...reference, worldLandmarks: undefined }, reference);
    expect(noTargets.coverage.joints).toMatchObject({ targetCount: 0, excluded: { leftElbow: "reference-unavailable" } });
    expect(noTargets.coverage.joints.ratio).toBeUndefined();
    expect(review(noTargets).details).toContainEqual({ label: "신체 3D 각도 참고", result: "비교 대상 아님" });
    expect(review().details).toContainEqual({ label: "신체 3D 참고", result: "일치" });
  });
});
