import { describe, expect, it } from "vitest";
import { classifyBlink } from "../src/lib/mediapipe/capture-face";
import { diagnoseCapture } from "../src/features/capture/post-capture-diagnosis";
import { classifySharpness } from "../src/features/capture/sharpness";
import { compareOrientation } from "../src/features/orientation/orientation-analyzer";
import { compareBodyLocal3D } from "../src/features/pose/body-local-3d-comparator";
import type { Landmark, PoseData } from "../src/types/pose";

function subject(): PoseData {
  const worldLandmarks: Landmark[] = [];
  for (const [left, x, y] of [
    [11, 0.30, -0.42], [13, 0.45, -0.20], [15, 0.55, 0.02],
    [23, 0.20, 0.00], [25, 0.20, 0.35], [27, 0.18, 0.70],
  ]) {
    worldLandmarks[left] = { x, y, z: 0 };
    worldLandmarks[left + 1] = { x: -x, y, z: 0 };
  }
  const landmarks = worldLandmarks.map(({ x, y }) => ({ x: 0.5 + x / 3, y: 0.48 + y / 2 }));
  landmarks[0] = { x: 0.5, y: 0.20 };
  landmarks[7] = { x: 0.57, y: 0.20 };
  landmarks[8] = { x: 0.43, y: 0.20 };
  return { frame: { width: 400, height: 600 }, landmarks, worldLandmarks };
}

describe("orientation and 3D cues", () => {
  it("distinguishes turning the torso from changing pose in body-local coordinates", () => {
    const reference = subject();
    const worldLandmarks = reference.worldLandmarks?.map(point => ({
      ...point, x: (point.z ?? 0) + 0.5, y: point.y, z: -point.x,
    }));
    const turned = { ...reference, worldLandmarks };
    expect(compareOrientation(reference, turned)).toMatchObject({ torso: "not-matched", head: "matched" });
    expect(compareBodyLocal3D(reference, turned)).toBe("matched");
  });

  it("detects a limb moving in depth and a head shift with valid landmarks", () => {
    const reference = subject();
    const worldLandmarks = reference.worldLandmarks?.map((joint, i) => i === 13 ? { ...joint, z: 0.35 } : joint);
    const landmarks = reference.landmarks.map((point, i) => i === 0 ? { ...point, x: point.x + 0.05 } : point);
    const changed = { ...reference, worldLandmarks, landmarks };
    expect(compareBodyLocal3D(reference, changed)).toBe("not-matched");
    expect(compareOrientation(reference, changed)).toMatchObject({ torso: "matched", head: "not-matched" });
  });

  it("withholds cues when the head is obscured or world landmarks are missing", () => {
    const reference = subject();
    const landmarks = reference.landmarks.map((point, index) => index === 7 ? { ...point, visibility: 0.25 } : point);
    const unclear = { ...reference, worldLandmarks: undefined, landmarks };
    expect(compareOrientation(reference, unclear)).toMatchObject({ torso: "matched", head: "unavailable", torsoAxes: { yaw: { status: "unavailable" } } });
    expect(compareBodyLocal3D(reference, unclear)).toBe("unavailable");
  });
});

function image(value: (x: number, y: number) => number) {
  const width = 64;
  const height = 64;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data.set([value(x, y), value(x, y), value(x, y), 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

describe("capture quality", () => {
  it("distinguishes strong edges, washed-out detail, and a flat image", () => {
    expect(classifySharpness(image(x => x < 32 ? 0 : 255))).toBe("clear");
    expect(classifySharpness(image(x => x * 4))).toBe("soft");
    expect(classifySharpness(image(() => 128))).toBe("unavailable");
  });

  it("classifies confident eye cues and withholds uncertain results", () => {
    expect(classifyBlink(0.1, 0.2)).toBe("open");
    expect(classifyBlink(0.8, 0.1)).toBe("unavailable");
    expect(classifyBlink(0.8, 0.9)).toBe("closed");
    expect(classifyBlink(0.5, 0.45)).toBe("unavailable");
    expect(classifyBlink(0.9, undefined)).toBe("unavailable");
  });

  it("keeps a 2D hard match even when optional direction and quality cues differ", () => {
    const diagnosis = diagnoseCapture({
      referenceId: "sample", mode: "pose", capturedAtMs: 1000, status: "matched",
      pose: { status: "available", result: { matched: true, jointErrors: {} } },
      diagnostics: { torso: "not-matched", head: "unavailable", bodyLocal3D: "not-matched", eyes: "closed", sharpness: "soft" },
    });
    expect(diagnosis.pose).toBe("일치");
    expect(diagnosis.tip).toContain("몸통 방향");
    expect(diagnosis.details).toContainEqual({ label: "눈 상태", result: "눈 감김 가능성" });
  });
});
