import { detectImagePose } from "../../lib/mediapipe/image-pose-landmarker";
import { estimateAdaptiveReferenceFace } from "../../lib/mediapipe/face-landmarker";
import type { ReferenceData } from "../../types/reference";
import { validateAdaptiveReference } from "./adaptive-reference";

// Increment when the model, SDK, or validation policy changes.
export const referenceAnalysisVersion = "adaptive-face-2";
const successfulAnalysis = new Map<string, ReferenceData>();

export function hasCurrentReferenceAnalysis(
  reference: ReferenceData | undefined,
): reference is ReferenceData & { readonly analysisVersion: typeof referenceAnalysisVersion } {
  return reference?.analysisVersion === referenceAnalysisVersion;
}

export async function analyzeReference(entry: { id: string; imageUrl: string }, signal?: AbortSignal) {
  const key = `${referenceAnalysisVersion}:${entry.id}`;
  const cached = successfulAnalysis.get(key);
  if (cached && cached.faceAnalysis !== "retry") return { ok: true as const, reference: cached };
  const result = await analyzeReferenceImage(entry.id, entry.imageUrl, signal, cached);
  if (result.ok && hasCurrentReferenceAnalysis(result.reference) && !signal?.aborted) {
    successfulAnalysis.set(key, result.reference);
  }
  return result;
}

export async function analyzeReferenceImage(
  id: string, imageUrl: string, signal?: AbortSignal, cached?: ReferenceData,
) {
  const image = new Image();
  image.src = imageUrl;
  try {
    await image.decode();
  } catch {
    return cached ? { ok: true as const, reference: cached }
      : { ok: false as const, message: "레퍼런스 사진을 불러올 수 없습니다." };
  }

  const frame = { width: image.naturalWidth, height: image.naturalHeight };
  let detected;
  try {
    detected = hasCurrentReferenceAnalysis(cached) && cached.kind === "body"
      ? { landmarks: [cached.pose.landmarks], worldLandmarks: cached.pose.worldLandmarks && [cached.pose.worldLandmarks] }
      : await detectImagePose(image);
  } catch {
    return cached ? { ok: true as const, reference: cached }
      : { ok: false as const, message: "사진 분석을 시작할 수 없습니다. 다시 시도해 주세요." };
  }

  const pose = detected.landmarks.length === 1 ? { frame, landmarks: detected.landmarks[0] } : undefined;
  const faces = detected.landmarks.length > 1 ? undefined : await estimateAdaptiveReferenceFace(image, pose, signal);
  return validateAdaptiveReference(id, referenceAnalysisVersion, frame, detected.landmarks, detected.worldLandmarks, faces);
}

export type ReferenceAnalysis = Awaited<ReturnType<typeof analyzeReferenceImage>>;

export async function analyzeReferenceBlob(
  id: string, blob: Blob, signal?: AbortSignal, cached?: ReferenceData,
): Promise<ReferenceAnalysis> {
  if (hasCurrentReferenceAnalysis(cached) && cached.faceAnalysis !== "retry") return { ok: true, reference: cached };
  const url = URL.createObjectURL(blob);
  try {
    return await analyzeReferenceImage(id, url, signal, cached);
  } finally {
    URL.revokeObjectURL(url);
  }
}
