import { afterEach, expect, it, vi } from "vitest";
import { analyzeReference, hasCurrentReferenceAnalysis, referenceAnalysisVersion } from "../src/features/reference/reference-analysis";
import { estimateReferenceFace } from "../src/lib/mediapipe/face-landmarker";
import { detectImagePose } from "../src/lib/mediapipe/image-pose-landmarker";
import type { ReferenceData } from "../src/types/reference";

vi.mock("../src/lib/mediapipe/face-landmarker", () => ({ estimateReferenceFace: vi.fn() }));
vi.mock("../src/lib/mediapipe/image-pose-landmarker", () => ({ detectImagePose: vi.fn() }));
vi.mock("../src/features/reference/reference-validator", () => ({
  validateReference: (id: string, analysisVersion: string): { ok: true; reference: ReferenceData } => ({
    ok: true,
    reference: {
      id,
      analysisVersion,
      pose: { frame: { width: 400, height: 600 }, landmarks: [{ x: 0.5, y: 0.3 }, , { x: 0.45, y: 0.28 }, , , { x: 0.55, y: 0.28 }] as ReferenceData["pose"]["landmarks"] },
      composition: {
        centerX: 0.5, centerY: 0.5, width: 0.5, height: 0.5,
        bounds: { left: 0.25, top: 0.25, right: 0.75, bottom: 0.75 },
        margins: { left: 0.25, top: 0.25, right: 0.25, bottom: 0.25 },
      },
    },
  }),
}));

afterEach(() => vi.unstubAllGlobals());

it("retries a temporary face failure and caches a completed Reference estimate", async () => {
  vi.stubGlobal("Image", class {
    naturalWidth = 400;
    naturalHeight = 600;
    async decode() {}
  });
  vi.mocked(detectImagePose).mockResolvedValue({
    landmarks: [], worldLandmarks: [], segmentationMasks: [], close: vi.fn(),
  });
  const direction = { yawProxy: 0, pitchProxy: 0.2, rollDegrees: 0 };
  vi.mocked(estimateReferenceFace).mockResolvedValueOnce(undefined).mockResolvedValueOnce({ direction });
  const entry = { id: "face-retry", imageUrl: "/face-retry.jpg" };

  const fallback = await analyzeReference(entry);
  expect(fallback).toMatchObject({
    ok: true,
    reference: { analysisVersion: referenceAnalysisVersion, faceAnalysis: "retry" },
  });
  expect(fallback.ok && hasCurrentReferenceAnalysis(fallback.reference)).toBe(true);
  const completed = await analyzeReference(entry);
  expect(completed).toMatchObject({
    ok: true,
    reference: { analysisVersion: referenceAnalysisVersion, faceDirection: direction },
  });
  expect(completed.ok && hasCurrentReferenceAnalysis(completed.reference)).toBe(true);
  expect(await analyzeReference(entry)).toEqual(completed);
  expect(estimateReferenceFace).toHaveBeenCalledTimes(2);
  expect(detectImagePose).toHaveBeenCalledTimes(1);
});
