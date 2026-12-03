import { describe, expect, it } from "vitest";
import { evaluateLiveMatch } from "../src/features/guidance/live-match";
import { validateReference } from "../src/features/reference/reference-validator";
import type { Landmark } from "../src/types/pose";

const frame = { width: 100, height: 200 };

function pose(): Landmark[] {
  const landmarks: Landmark[] = [];
  landmarks[0] = { x: 0.5, y: 0.12 };
  for (const [left, y, offset] of [
    [11, 0.25, 0.11], [13, 0.38, 0.17], [15, 0.50, 0.18],
    [23, 0.52, 0.10], [25, 0.68, 0.09], [27, 0.86, 0.09],
  ]) {
    landmarks[left] = { x: 0.5 - offset, y };
    landmarks[left + 1] = { x: 0.5 + offset, y };
  }
  return landmarks;
}

function validate(poses: Landmark[][]) {
  return validateReference("sample", "test", frame, poses);
}

describe("reference validator", () => {
  it("accepts a single visible 2D pose and derives normalized composition", () => {
    const result = validate([pose()]);
    if (!result.ok) throw new Error(result.message);
    expect(result.reference.pose).toMatchObject({ frame });
    expect(result.reference.pose.worldLandmarks).toBeUndefined();
    expect(result.reference.composition.centerX).toBeCloseTo(0.5);
    expect(result.reference.composition.bounds.top).toBeCloseTo(0.12);
    expect(result.reference.composition.margins.bottom).toBeCloseTo(0.14);
  });

  it("keeps the reliable head boundary in a full-reference composition", () => {
    const base = pose();
    const result = validateReference("full", "test", { width: 300, height: 400 }, [base]);
    if (!result.ok) throw new Error(result.message);
    const shiftedHead = pose();
    shiftedHead[0] = { ...base[0], y: 0.20 };
    const current = { frame: { width: 300, height: 400 }, landmarks: shiftedHead };
    expect(evaluateLiveMatch(result.reference, current, "pose").status).toBe("matched");
    expect(evaluateLiveMatch(result.reference, current, "full-composition").status).toBe("not-matched");
  });

  it("distinguishes a missing person from multiple people", () => {
    expect(validate([])).toMatchObject({ ok: false, reason: "noPerson" });
    expect(validate([pose(), pose()])).toMatchObject({ ok: false, reason: "multiplePeople" });
  });

  it("excludes cropped and low-confidence joints without losing usable angles", () => {
    const cropped = pose();
    cropped[27] = { ...cropped[27], y: 1.02 };
    expect(validate([cropped])).toMatchObject({ ok: true, reference: { scope: { kind: "partial" } } });

    const obscured = pose();
    obscured[11] = { ...obscured[11], visibility: 0.2 };
    expect(validate([obscured])).toMatchObject({ ok: true, reference: { scope: { kind: "partial" } } });
  });

  it("rejects a small subject and omits a collapsed comparison", () => {
    const small = pose().map(joint => ({ x: 0.4 + joint.x / 5, y: 0.4 + joint.y / 5 }));
    expect(validate([small])).toMatchObject({ ok: false, reason: "tooSmall" });

    const collapsed = pose();
    collapsed[15] = collapsed[13];
    const result = validate([collapsed]);
    if (!result.ok) throw new Error(result.message);
    expect(result.reference.scope?.angles).not.toContain("leftElbow");
    expect(result.reference.scope?.segments).not.toContain("leftForearm");
  });
});
