import { detectImagePose } from "../../lib/mediapipe/image-pose-landmarker";
import { estimateReferenceFace } from "../../lib/mediapipe/face-landmarker";
import type { ReferenceData } from "../../types/reference";
import { faceSubject } from "../orientation/face-direction";
import { validateReference } from "./reference-validator";

// Increment when the model, SDK, or validation policy changes.
export const referenceAnalysisVersion = "pose-coverage-1";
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
  if (cached) {
    const image = new Image();
    image.src = entry.imageUrl;
    try {
      await image.decode();
      const reference = await withFace(cached, image, signal);
      if (!signal?.aborted) successfulAnalysis.set(key, reference);
      return { ok: true as const, reference };
    } catch {
      return { ok: true as const, reference: cached };
    }
  }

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
  return { ok: true as const, reference: await withFace(result.reference, image, signal) };
}

async function withFace(reference: ReferenceData, image: HTMLImageElement, signal?: AbortSignal): Promise<ReferenceData> {
  if (!faceSubject(reference.pose)) return { ...reference, faceAnalysis: "not-applicable" };
  const estimate = await estimateReferenceFace(image, reference.pose, signal);
  return estimate
    ? { ...reference, faceDirection: estimate.direction, faceAnalysis: "complete" }
    : { ...reference, faceAnalysis: "retry" };
}

export type ReferenceAnalysis = Awaited<ReturnType<typeof analyzeReferenceImage>>;

export async function analyzeReferenceBlob(
  id: string, blob: Blob, signal?: AbortSignal, cached?: ReferenceData,
): Promise<ReferenceAnalysis> {
  const current = hasCurrentReferenceAnalysis(cached) ? cached : undefined;
  if (current && current.faceAnalysis !== "retry") return { ok: true, reference: current };
  const url = URL.createObjectURL(blob);
  try {
    if (!current) return await analyzeReferenceImage(id, url, signal);
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      return { ok: true, reference: current };
    }
    return { ok: true, reference: await withFace(current, image, signal) };
  } finally {
    URL.revokeObjectURL(url);
  }
}
