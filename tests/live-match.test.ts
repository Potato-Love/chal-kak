import { describe, expect, it } from "vitest";
import type { Landmark, PoseData } from "../src/types/pose";
import type { ReferenceData } from "../src/types/reference";
import { matchComposition, projectLandmarks, subjectComposition } from "../src/features/composition/composition-matcher";
import { evaluateLiveMatch } from "../src/features/guidance/live-match";
import { getAnalysisFeedback } from "../src/features/guidance/analysis-feedback";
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

  it.each([
    { part: "head", index: 7, targetY: 0.02, croppedY: -0.01 },
    { part: "toe", index: 31, targetY: 0.98, croppedY: 1.01 },
  ])("blocks Auto Shoot when the $part falls outside the camera crop even with matching joints", ({ index, targetY, croppedY }) => {
    const pose = sample();
    const landmarks = [...pose.landmarks];
    landmarks[index] = { x: 0.50, y: targetY, visibility: 0.9 };
    const target = { ...pose, landmarks };
    const reference: ReferenceData = {
      id: "ref", analysisVersion: "test", pose: target, composition: subjectComposition(landmarks)!,
    };
    // The full sensor frame is taller than the preview. The extremity is still in the sensor frame.
    const cameraLandmarks = landmarks.map((point, i) => point && ({
      ...point, y: ((i === index ? croppedY : point.y) * 400 + 100) / 600,
    }));
    const current = { frame: { width: 300, height: 600 }, landmarks: cameraLandmarks };

    const poseOnly = evaluateLiveMatch(reference, current, "pose");
    expect(poseOnly).toMatchObject({ pose: "matched", status: "matched", autoShootMatch: false });
    expect(evaluateLiveMatch(reference, current, "full-composition"))
      .toMatchObject({ composition: "unavailable", status: "unavailable", autoShootMatch: false });
    expect(getAnalysisFeedback(current, poseOnly, true)).toContain("머리나 발이 화면 밖에 있습니다.");
    expect(getAnalysisFeedback(current, poseOnly, false)).toBeUndefined();

    const unreliable = [...cameraLandmarks];
    unreliable[index] = { ...unreliable[index], visibility: 0.2 };
    expect(evaluateLiveMatch(reference, { ...current, landmarks: unreliable }, "pose").autoShootMatch).toBe(true);
    expect(evaluateLiveMatch(reference, target, "full-composition").autoShootMatch).toBe(true);
  });
});

describe("unavailable analysis feedback", () => {
  const pose = sample();
  const reference: ReferenceData = {
    id: "ref", analysisVersion: "test", pose, composition: subjectComposition(pose.landmarks)!,
  };

  it("asks the user to enter the frame when the model did not detect a person", () => {
    const match = evaluateLiveMatch(reference, undefined, "pose");
    expect(getAnalysisFeedback(undefined, match, false)).toContain("인물을 찾지 못했습니다.");
  });

  it("identifies a low-confidence joint and suggests showing it to the camera", () => {
    const landmarks = pose.landmarks.map((joint, index) => index === 15 ? { ...joint, visibility: 0.1 } : joint);
    const current = { ...pose, landmarks };
    const match = evaluateLiveMatch(reference, current, "pose");
    expect(match.pose).toBe("unavailable");
    expect(getAnalysisFeedback(current, match, false)).toContain("왼쪽 손목 부위가 잘 보이지 않습니다.");
  });

  it("detects a limb outside the visible crop without changing the pose-only verdict", () => {
    const current = {
      frame: { width: 600, height: 400 },
      landmarks: pose.landmarks.map(point => ({ ...point, x: 0.25 + (point.x + 0.34) / 2 })),
    };
    const match = evaluateLiveMatch(reference, current, "pose");
    expect(match).toMatchObject({ pose: "matched", composition: "unavailable" });
    expect(getAnalysisFeedback(current, match, false)).toBeUndefined();
    expect(getAnalysisFeedback(current, match, true)).toContain("화면 밖에 있습니다.");
  });

  it("reports overlapping joints as a geometry issue and clears the hint when tracking recovers", () => {
    const landmarks = [...pose.landmarks];
    landmarks[15] = landmarks[13];
    const current = { ...pose, landmarks };
    const match = evaluateLiveMatch(reference, current, "pose");
    expect(getAnalysisFeedback(current, match, false)).toContain("관절 각도를 계산하기 어렵습니다.");
    expect(getAnalysisFeedback(pose, evaluateLiveMatch(reference, pose, "pose"), false)).toBeUndefined();
  });
});
