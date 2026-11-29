import { detectImagePose } from "../../lib/mediapipe/image-pose-landmarker";
import type { ReferenceData } from "../../types/reference";
import { validateReference } from "./reference-validator";

// Increment when the model, SDK, or validation policy changes.
const analysisVersion = "pose-full-1";
const successfulAnalysis = new Map<string, ReferenceData>();

export async function analyzeReference(entry: { id: string; imageUrl: string }) {
  const key = `${analysisVersion}:${entry.id}`;
  const cached = successfulAnalysis.get(key);
  if (cached) return { ok: true as const, reference: cached };

  const image = new Image();
  image.src = entry.imageUrl;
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
    entry.id,
    analysisVersion,
    { width: image.naturalWidth, height: image.naturalHeight },
    detected.landmarks,
    detected.worldLandmarks,
  );
  if (result.ok) successfulAnalysis.set(key, result.reference);
  return result;
}
