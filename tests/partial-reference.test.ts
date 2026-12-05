import { describe, expect, it } from "vitest";
import { advanceAutoShoot } from "../src/features/capture/auto-shoot";
import { diagnoseCapture } from "../src/features/capture/post-capture-diagnosis";
import { getAnalysisFeedback } from "../src/features/guidance/analysis-feedback";
import { evaluateLiveMatch } from "../src/features/guidance/live-match";
import { validateReference } from "../src/features/reference/reference-validator";
import type { Landmark, PoseData } from "../src/types/pose";

const frame = { width: 300, height: 400 };
function arm(): Landmark[] {
  const points: Landmark[] = [];
  points[11] = { x: 0.25, y: 0.4, visibility: 0.95 };
  points[13] = { x: 0.5, y: 0.4, visibility: 0.95 };
  points[15] = { x: 0.75, y: 0.4, visibility: 0.95 };
  return points;
}

function getReference(landmarks = arm()) {
  const result = validateReference("arm", "test", frame, [landmarks]);
  if (!result.ok) throw new Error(result.message);
  return result.reference;
}

describe("partial reference coverage", () => {
  it("accepts a straight single limb and excludes unrelated visible points from both comparisons", () => {
    const reference = getReference();
    expect(reference.scope).toMatchObject({ kind: "single-limb", joints: [11, 13, 15], angles: ["leftElbow"] });
    const landmarks = arm();
    landmarks[27] = { x: 0.8, y: 0.98, visibility: 0.99 };
    expect(evaluateLiveMatch(reference, { frame, landmarks }, "full-composition"))
      .toMatchObject({ status: "matched", autoShootMatch: true });
  });

  it("accepts an upper-body reference and omits an obscured wrist", () => {
    const points = arm();
    points[12] = { x: 0.3, y: 0.55, visibility: 0.9 };
    points[14] = { x: 0.55, y: 0.62, visibility: 0.9 };
    points[16] = { x: 0.9, y: 0.68, visibility: 0.05 };
    const reference = getReference(points);
    expect(reference.scope).toMatchObject({ kind: "partial", joints: [11, 12, 13, 14, 15] });
    expect(evaluateLiveMatch(reference, { frame, landmarks: points }, "full-composition").status).toBe("matched");
  });

  it("rejects a short, low-confidence, or incomplete single limb", () => {
    const short = arm().map(point => ({ ...point, x: 0.4 + point.x * 0.04 }));
    expect(validateReference("short", "test", frame, [short])).toMatchObject({ ok: false, reason: "tooSmall" });
    const low = arm();
    low[15] = { ...low[15], presence: 0.4 };
    expect(validateReference("low", "test", frame, [low])).toMatchObject({ ok: false });
    const weakWithExtraSegment = arm().map(point => ({ ...point, visibility: 0.46 }));
    weakWithExtraSegment[24] = { x: 0.5, y: 0.6, visibility: 0.95 };
    weakWithExtraSegment[26] = { x: 0.5, y: 0.7, visibility: 0.95 };
    expect(validateReference("weak", "test", frame, [weakWithExtraSegment])).toMatchObject({ ok: false });
    const incomplete = arm().slice(0, 14);
    expect(validateReference("missing", "test", frame, [incomplete])).toMatchObject({ ok: false });
  });

  it("keeps position and scale independent from pose, but rejects a required wrist outside the output", () => {
    const reference = getReference();
    const moved = arm().map(point => ({ ...point, x: 0.2 + point.x / 2 }));
    expect(evaluateLiveMatch(reference, { frame, landmarks: moved }, "pose").status).toBe("matched");
    expect(evaluateLiveMatch(reference, { frame, landmarks: moved }, "full-composition").status).toBe("not-matched");

    const landscapeFrame = { width: 800, height: 400 };
    const clipped: PoseData = { frame: landscapeFrame, landmarks: arm() };
    const match = evaluateLiveMatch(reference, clipped, "pose");
    expect(match).toMatchObject({ status: "unavailable", autoShootMatch: false, missing: [11, 15] });
    expect(getAnalysisFeedback(clipped, match, true)).toContain("손목");
    const review = diagnoseCapture({
      referenceId: reference.id, mode: "pose", capturedAtMs: 1, status: match.status,
      scope: match.scope, missingJoints: match.missing, pose: match.poseAssessment,
    });
    expect(review.pose).toBe("분석 불가");
    expect(review.details).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "비교 범위" }),
      { label: "촬영 시 누락된 관절", result: "2곳 · 분석 불가" },
    ]));
  });

  it("supports a stable horizontal single limb and resets the countdown on required point loss", () => {
    const reference = getReference();
    const indices = reference.scope?.joints;
    const pose = reference.pose;
    let step = advanceAutoShoot(null, pose, 0, indices);
    for (let time = 300; time <= 2_700; time += 300) {
      step = advanceAutoShoot(step.window, pose, time, indices);
    }
    expect(step.countdown).toBe(1);
    expect(advanceAutoShoot(step.window, pose, 3_000, indices).shouldCapture).toBe(true);
    const missing = { frame, landmarks: arm().slice(0, 14) };
    const match = evaluateLiveMatch(reference, missing, "pose");
    expect(advanceAutoShoot(step.window, match.autoShootMatch ? missing : undefined, 3_000, indices))
      .toEqual({ window: null, countdown: null, shouldCapture: false, reason: "analysis" });
  });
});
