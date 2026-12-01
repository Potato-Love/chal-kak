import { detectImagePose } from "../../lib/mediapipe/image-pose-landmarker";
import { estimateReferenceFace } from "../../lib/mediapipe/face-landmarker";
import type { ReferenceData } from "../../types/reference";
import { validateReference } from "./reference-validator";

// Increment when the model, SDK, or validation policy changes.
export const referenceAnalysisVersion = "pose-full-face-2";
const poseOnlyAnalysisVersion = "pose-full-1";
const successfulAnalysis = new Map<string, ReferenceData>();

export function hasCurrentReferenceAnalysis(
  reference: ReferenceData | undefined,
): reference is ReferenceData & { readonly analysisVersion: typeof referenceAnalysisVersion } {
  return reference?.analysisVersion === referenceAnalysisVersion;
}

export async function analyzeReference(entry: { id: string; imageUrl: string }, signal?: AbortSignal) {
  const key = `${referenceAnalysisVersion}:${entry.id}`;
  const cached = successfulAnalysis.get(key);
  if (cached) return { ok: true as const, reference: cached };

  const result = await analyzeReferenceImage(entry.id, entry.imageUrl, signal);
  if (result.ok && hasCurrentReferenceAnalysis(result.reference) && !signal?.aborted) {
    successfulAnalysis.set(key, result.reference);
  }
  return result;
}

export async function analyzeReferenceImage(id: string, imageUrl: string, signal?: AbortSignal) {
  const image = new Image();
  image.src = imageUrl;
  try {
    await image.decode();
  } catch {
    return { ok: false as const, message: "레퍼런스 사진을 불러올 수 없습니다." };
  }

  let detected;
  try {
    detected = await detectImagePose(image);
  } catch {
    return { ok: false as const, message: "사진 분석을 시작할 수 없습니다. 다시 시도해 주세요." };
  }

  const result = validateReference(
    id,
    referenceAnalysisVersion,
    { width: image.naturalWidth, height: image.naturalHeight },
    detected.landmarks,
    detected.worldLandmarks,
  );
  if (!result.ok) return result;
  const faceEstimate = await estimateReferenceFace(image, result.reference.pose, signal);
  if (!faceEstimate) {
    // Reuse the valid pose for this session and retry the face model on the next selection.
    return { ok: true as const, reference: { ...result.reference, analysisVersion: poseOnlyAnalysisVersion } };
  }
  return { ok: true as const, reference: { ...result.reference, faceDirection: faceEstimate.direction } };
}

export type ReferenceAnalysis = Awaited<ReturnType<typeof analyzeReferenceImage>>;

export async function analyzeReferenceBlob(id: string, blob: Blob, signal?: AbortSignal): Promise<ReferenceAnalysis> {
  const url = URL.createObjectURL(blob);
  try {
    return await analyzeReferenceImage(id, url, signal);
  } finally {
    URL.revokeObjectURL(url);
  }
}
