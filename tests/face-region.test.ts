import { describe, expect, it } from "vitest";
import { faceDetectionCrop, mapCroppedFaceLandmarks, normalizeFaceLandmarks } from "../src/lib/mediapipe/face-region.mjs";
import type { Landmark } from "../src/types/pose";

describe("shared MediaPipe face geometry", () => {
  it("bounds the crop in source pixels and maps detections back to the same frame", () => {
    const frame = { width: 300, height: 600 };
    const landmarks: Landmark[] = [];
    landmarks[0] = { x: 0.10, y: 0.12 };
    landmarks[2] = { x: 0.14, y: 0.10 };
    landmarks[5] = { x: 0.06, y: 0.10 };
    const crop = faceDetectionCrop({ frame, landmarks });
    expect(crop).toEqual({ x: 0, y: expect.closeTo(6), size: expect.closeTo(120) });
    expect(mapCroppedFaceLandmarks([{ x: 0.25, y: 0.55 }], frame, crop!)).toEqual([
      { x: expect.closeTo(0.10), y: expect.closeTo(0.12) },
    ]);

    landmarks[5] = { ...landmarks[5], presence: 0.4 };
    expect(faceDetectionCrop({ frame, landmarks })).toBeUndefined();
  });

  it("drops the SDK's unused whole-mesh visibility sentinel and preserves per-point confidence", () => {
    const face = Array.from({ length: 478 }, () => ({ x: 0.2, y: 0.3, visibility: 0 }));
    expect(normalizeFaceLandmarks(face)[33]).toEqual({ x: 0.2, y: 0.3 });
    face[263] = { ...face[263], visibility: 0.91 };
    expect(normalizeFaceLandmarks(face)).toBe(face);
    expect(normalizeFaceLandmarks(face)[33].visibility).toBe(0);
  });
});
