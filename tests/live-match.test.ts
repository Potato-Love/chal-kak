import { describe, expect, it } from "vitest";
import type { Landmark, PoseData } from "../src/types/pose";
import type { ReferenceData } from "../src/types/reference";
import { matchComposition, projectLandmarks, subjectComposition } from "../src/features/composition/composition-matcher";
import { evaluateLiveMatch } from "../src/features/guidance/live-match";
import { matchPose } from "../src/features/pose/pose-matcher";

function sample(): PoseData {
  const landmarks: Landmark[] = [];
  landmarks[0] = { x: 0.48, y: 0.22 };
  for (const [left, y, offset] of [
    [11, 0.31, 0.11], [13, 0.40, 0.15], [15, 0.49, 0.18],
    [23, 0.53, 0.10], [25, 0.66, 0.10], [27, 0.78, 0.12],
  ]) {
    landmarks[left] = { x: 0.5 - offset, y };
    landmarks[left + 1] = { x: 0.5 + offset, y };
  }
  return { frame: { width: 300, height: 400 }, landmarks };
}

describe("live 2D matching", () => {
  it("ignores translation and uniform size changes for pose and reports them for composition", () => {
    const pose = sample();
    const composition = subjectComposition(pose.landmarks)!;
    const reference: ReferenceData = { id: "ref", analysisVersion: "test", pose, composition };
    const current = {
      ...pose,
      landmarks: pose.landmarks.map(({ x, y }) => ({ x: x * 0.75 + 0.24, y: y * 0.75 + 0.12 })),
    };
    const poseOnly = evaluateLiveMatch(reference, current, "pose");
    const full = evaluateLiveMatch(reference, current, "full-composition");
    expect(full).toMatchObject({ pose: "matched", composition: "not-matched", status: "not-matched" });
    expect(poseOnly.status).toBe("matched");
    expect(poseOnly.points[11].x).toBeCloseTo(current.landmarks[11].x);
    expect(full.points[11].x).toBeCloseTo(pose.landmarks[11].x);
  });

  it("compares angles in source pixels even when the source aspect ratios differ", () => {
    const reference = sample();
    const current = {
      frame: { width: 600, height: 400 },
      landmarks: reference.landmarks.map(({ x, y }) => ({ x: 0.25 + x / 2, y })),
    };
    expect(matchPose(reference, current)).toMatchObject({ status: "available", result: { matched: true } });
    const projected = projectLandmarks(current, "cover");
    expect(projected[11].x).toBeCloseTo(reference.landmarks[11].x);
    expect(projected[11].y).toBeCloseTo(reference.landmarks[11].y);
  });

  it("reports changed limb direction and distinguishes missing joints from a mismatch", () => {
    const reference = sample();
    const changed = [...reference.landmarks];
    changed[15] = { x: 0.62, y: 0.44 };
    expect(matchPose(reference, { ...reference, landmarks: changed })).toMatchObject({
      status: "available", result: { matched: false },
    });
    changed[15] = { ...changed[15], visibility: 0.1 };
    expect(matchPose(reference, { ...reference, landmarks: changed })).toEqual({ status: "unavailable" });
  });

  it("requires both assessments only in the combined mode and rejects an off-frame composition", () => {
    const pose = sample();
    const reference: ReferenceData = {
      id: "ref", analysisVersion: "test", pose, composition: subjectComposition(pose.landmarks)!,
    };
    expect(evaluateLiveMatch(reference, pose, "full-composition").status).toBe("matched");
    const offFrame = { ...pose, landmarks: pose.landmarks.map(point => ({ ...point, x: point.x + 0.34 })) };
    expect(evaluateLiveMatch(reference, offFrame, "full-composition").status).toBe("unavailable");
    expect(evaluateLiveMatch(reference, offFrame, "pose").status).toBe("matched");
    expect(matchComposition(reference.composition, undefined)).toEqual({ status: "unavailable" });
  });
});
