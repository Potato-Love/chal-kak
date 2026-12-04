import { afterEach, expect, it, vi } from "vitest";
import { analyzeReference, analyzeReferenceBlob, hasCurrentReferenceAnalysis, referenceAnalysisVersion } from "../src/features/reference/reference-analysis";
import { estimateAdaptiveReferenceFace } from "../src/lib/mediapipe/face-landmarker";
import { detectImagePose } from "../src/lib/mediapipe/image-pose-landmarker";
import { validateReference } from "../src/features/reference/reference-validator";
import type { Landmark } from "../src/types/pose";

vi.mock("../src/lib/mediapipe/face-landmarker", () => ({ estimateAdaptiveReferenceFace: vi.fn() }));
vi.mock("../src/lib/mediapipe/image-pose-landmarker", () => ({ detectImagePose: vi.fn() }));

const frame = { width: 400, height: 600 };
const arm: Landmark[] = [];
arm[11] = { x: 0.25, y: 0.5, visibility: 0.95 };
arm[13] = { x: 0.50, y: 0.5, visibility: 0.95 };
arm[15] = { x: 0.75, y: 0.5, visibility: 0.95 };
const poseAnalysis = { landmarks: [arm.map(point => ({ ...point, z: 0, visibility: 0.95 }))], worldLandmarks: [], segmentationMasks: [], close: vi.fn() };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function stubImage() {
  vi.stubGlobal("Image", class {
    naturalWidth = frame.width;
    naturalHeight = frame.height;
    async decode() {}
  });
}

it("retries a temporary face model failure without discarding valid body analysis", async () => {
  stubImage();
  vi.mocked(detectImagePose).mockResolvedValue(poseAnalysis);
  vi.mocked(estimateAdaptiveReferenceFace).mockResolvedValueOnce(undefined).mockResolvedValueOnce({ count: 0 });
  const entry = { id: "face-retry", imageUrl: "/face-retry.jpg" };
  const fallback = await analyzeReference(entry);
  expect(fallback).toMatchObject({
    ok: true,
    reference: { analysisVersion: referenceAnalysisVersion, kind: "body", faceAnalysis: "retry" },
  });
  expect(fallback.ok && hasCurrentReferenceAnalysis(fallback.reference)).toBe(true);
  const completed = await analyzeReference(entry);
  expect(completed).toMatchObject({ ok: true, reference: { faceAnalysis: "complete" } });
  expect(await analyzeReference(entry)).toEqual(completed);
  expect(estimateAdaptiveReferenceFace).toHaveBeenCalledTimes(2);
  expect(detectImagePose).toHaveBeenCalledTimes(1);
});

it("uses a legacy analysis during temporary inference failure, then refreshes from the original", async () => {
  stubImage();
  const legacy = validateReference("arm", "pose-coverage-1", frame, [arm]);
  if (!legacy.ok) throw new Error(legacy.message);
  vi.mocked(detectImagePose).mockRejectedValueOnce(new Error("unavailable")).mockResolvedValueOnce(poseAnalysis);
  vi.mocked(estimateAdaptiveReferenceFace).mockResolvedValue({ count: 0 });
  const blob = new Blob(["jpeg"], { type: "image/jpeg" });
  expect(await analyzeReferenceBlob("arm", blob, undefined, legacy.reference)).toEqual(legacy);
  expect(await analyzeReferenceBlob("arm", blob, undefined, legacy.reference)).toMatchObject({
    ok: true, reference: { id: "arm", analysisVersion: referenceAnalysisVersion, kind: "body", scope: { kind: "single-limb" } },
  });
});
