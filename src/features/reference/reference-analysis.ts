import { detectImagePose } from "../../lib/mediapipe/image-pose-landmarker";
import type { ReferenceData } from "../../types/reference";
import { validateReference } from "./reference-validator";

// Increment when the model, SDK, or validation policy changes.
export const referenceAnalysisVersion = "pose-full-1";
const successfulAnalysis = new Map<string, ReferenceData>();

export async function analyzeReference(entry: { id: string; imageUrl: string }) {
  const key = `${referenceAnalysisVersion}:${entry.id}`;
  const cached = successfulAnalysis.get(key);
  if (cached) return { ok: true as const, reference: cached };

  const result = await analyzeReferenceImage(entry.id, entry.imageUrl);
  if (result.ok) successfulAnalysis.set(key, result.reference);
  return result;
}

export async function analyzeReferenceImage(id: string, imageUrl: string) {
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

  return validateReference(
    id,
    referenceAnalysisVersion,
    { width: image.naturalWidth, height: image.naturalHeight },
    detected.landmarks,
    detected.worldLandmarks,
  );
}

export type ReferenceAnalysis = Awaited<ReturnType<typeof analyzeReferenceImage>>;

export async function analyzeReferenceBlob(id: string, blob: Blob): Promise<ReferenceAnalysis> {
  const url = URL.createObjectURL(blob);
  try {
    return await analyzeReferenceImage(id, url);
  } finally {
    URL.revokeObjectURL(url);
  }
}
