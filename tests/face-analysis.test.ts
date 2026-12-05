import { describe, expect, it } from "vitest";
import { faceMatchesBody, readFaceEyes, readFaceSample } from "../src/features/orientation/face-analysis";
import type { Landmark, PoseData } from "../src/types/pose";

const frame = { width: 400, height: 600 };

function face(): Landmark[] {
  const landmarks: Landmark[] = [];
  landmarks[1] = { x: 0.51, y: 0.42 };
  landmarks[33] = { x: 0.40, y: 0.36 };
  landmarks[263] = { x: 0.60, y: 0.36 };
  landmarks[133] = { x: 0.47, y: 0.36 };
  landmarks[362] = { x: 0.53, y: 0.36 };
  landmarks[234] = { x: 0.35, y: 0.43 };
  landmarks[454] = { x: 0.65, y: 0.43 };
  landmarks[10] = { x: 0.50, y: 0.27 };
  landmarks[152] = { x: 0.50, y: 0.56 };
  return landmarks;
}

function blinks(left: number, right: number) {
  return [
    { categoryName: "eyeBlinkLeft", score: left },
    { categoryName: "eyeBlinkRight", score: right },
  ];
}

describe("independent face analysis", () => {
  it("estimates all three directions as ratios and degrees without body landmarks", () => {
    const sample = readFaceSample(face(), blinks(0.2, 0.1), frame)!;
    expect(sample.direction).toEqual({
      yawProxy: expect.closeTo(0.01 / 0.30),
      pitchProxy: expect.closeTo(0.06 / 0.29),
      rollDegrees: 0,
    });
    expect(sample.composition).toMatchObject({ bounds: { left: 0.35, right: 0.65, top: 0.27, bottom: 0.56 } });
    expect(sample.eyeSpan).toBeCloseTo(80 / Math.hypot(400, 600));
    expect(sample.eyes).toBe("open");
  });

  it("uses only reliable axes, and clamps a clipped contour to the sensor frame", () => {
    const landmarks = face();
    landmarks[10] = { x: 0.5, y: -0.04 };
    const sample = readFaceSample(landmarks, [], frame)!;
    expect(sample.direction).toEqual({ yawProxy: expect.closeTo(0.01 / 0.30), rollDegrees: 0 });
    expect(sample.composition.bounds.top).toBe(0);

    landmarks[454] = { ...landmarks[454], presence: 0.10 };
    landmarks[338] = { x: 0.6, y: 0.17 };
    expect(readFaceSample(landmarks, [], frame)?.direction).toEqual({ rollDegrees: 0 });
  });

  it("withholds a separated eye or cheek measurement without discarding the remaining axes", () => {
    const landmarks = face();
    landmarks[234] = { x: 0.50, y: 0.42 };
    landmarks[454] = { x: 0.53, y: 0.42 };
    landmarks[338] = { x: 0.61, y: 0.30 };
    landmarks[109] = { x: 0.39, y: 0.30 };
    landmarks[133] = { x: 0.402, y: 0.36 };
    const sample = readFaceSample(landmarks, blinks(0.9, 0.9), frame)!;
    expect(sample.direction).not.toHaveProperty("yawProxy");
    expect(sample.direction.pitchProxy).toBeDefined();
    expect(sample.direction.rollDegrees).toBe(0);
    expect(sample.eyes).toBe("unknown");
  });

  it("preserves roll when on-screen axes are rotated in a non-square sensor", () => {
    const landmarks = face().map(point => ({
      x: 0.5 - (point.y - 0.4) * frame.height / frame.width,
      y: 0.4 + (point.x - 0.5) * frame.width / frame.height,
    }));
    expect(readFaceSample(landmarks, [], frame)?.direction).toEqual({
      yawProxy: expect.closeTo(0.01 / 0.30),
      pitchProxy: expect.closeTo(0.06 / 0.29),
      rollDegrees: 90,
    });
  });

  it("rejects sub-resolution or non-finite geometry instead of accepting blendshapes alone", () => {
    expect(readFaceSample([], blinks(0.8, 0.9), frame)).toBeUndefined();
    expect(readFaceSample(face(), blinks(0.8, 0.9), { width: 80, height: 100 })).toBeUndefined();
    expect(readFaceSample(face(), [], { width: Number.NaN, height: 400 })).toBeUndefined();
  });

  it("separates both-open, both-closed, one-closed and unknown eyes", () => {
    expect(readFaceEyes(blinks(0.35, 0.0))).toBe("open");
    expect(readFaceEyes(blinks(0.66, 1.0))).toBe("closed");
    expect(readFaceEyes(blinks(0.2, 0.8))).toBe("wink");
    expect(readFaceEyes(blinks(0.8, 0.50))).toBe("unknown");
    expect(readFaceEyes(blinks(0.8, Number.NaN))).toBe("unknown");

    const landmarks = face();
    landmarks[133] = { ...landmarks[133], visibility: 0 };
    const sample = readFaceSample(landmarks, blinks(0.8, 0.9), frame)!;
    expect(sample.eyes).toBe("unknown");
    expect(sample.direction).toHaveProperty("yawProxy");
  });

  it("associates a face with compatible body anchors, not another subject", () => {
    const sample = readFaceSample(face(), [], frame)!;
    const landmarks: Landmark[] = [];
    landmarks[0] = { x: 0.51, y: 0.42 };
    landmarks[2] = { x: 0.57, y: 0.36 };
    landmarks[5] = { x: 0.43, y: 0.36 };
    const pose: PoseData = { frame, landmarks };
    expect(faceMatchesBody(sample, pose)).toBe(true);
    expect(faceMatchesBody(sample, { frame, landmarks: landmarks.map(point => ({ ...point, x: point.x + 0.15 })) })).toBe(false);
    expect(faceMatchesBody(sample, { ...pose, frame: { width: 401, height: 600 } })).toBe(false);
    expect(faceMatchesBody(sample, { frame, landmarks: [] })).toBe(false);
  });
});
