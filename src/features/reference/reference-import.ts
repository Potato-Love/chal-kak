import type { LocalReference } from "../../types/reference";
import { analyzeReferenceBlob } from "./reference-analysis";

const maxInputBytes = 12 * 1024 * 1024;
const maxOutputBytes = 3 * 1024 * 1024;
const maxPixels = 32_000_000;
const maxDimension = 8192;
const minDimension = 256;
const outputSide = 1600;
const fileExtensions: Record<string, readonly string[]> = {
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/webp": ["webp"],
};

function signatureMatches(bytes: Uint8Array, type: string) {
  if (type === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (type === "image/png") return [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte);
  if (type === "image/webp") {
    const header = new TextDecoder().decode(bytes);
    return header.startsWith("RIFF") && header.slice(8, 12) === "WEBP";
  }
  return false;
}

export async function validateReferenceFile(file: Pick<File, "name" | "type" | "size" | "slice">) {
  if (!file.size || file.size > maxInputBytes) return "12MB 이하의 사진을 선택해 주세요.";
  const extension = /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase();
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (!signatureMatches(head, file.type) || !extension || !fileExtensions[file.type]?.includes(extension)) {
    return "파일 확장자와 형식이 일치하는 JPEG, PNG 또는 WebP 사진을 선택해 주세요.";
  }
}

async function normalizeImage(file: File): Promise<{ image: Blob } | { error: string }> {
  const url = URL.createObjectURL(file);
  try {
    const input = new Image();
    input.src = url;
    try {
      await input.decode();
    } catch {
      return { error: "사진을 열 수 없습니다. 다른 파일을 선택해 주세요." };
    }
    const { naturalWidth: width, naturalHeight: height } = input;
    if (width < minDimension || height < minDimension) {
      return { error: "가로와 세로가 각각 256픽셀 이상인 사진을 선택해 주세요." };
    }
    if (Math.max(width, height) > maxDimension || width * height > maxPixels) {
      return { error: "사진 해상도가 너무 높습니다. 크기가 작은 사진을 선택해 주세요." };
    }

    const scale = Math.min(1, outputSide / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("Canvas unavailable");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(input, 0, 0, canvas.width, canvas.height);
    const image = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.9));
    return image?.type === "image/jpeg" && image.size > 0 && image.size <= maxOutputBytes
      ? { image } : { error: "사진을 저장할 크기로 변환하지 못했습니다." };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function importReference(file: File, createdAt: number): Promise<
  { ok: true; entry: LocalReference } | { ok: false; message: string }
> {
  const fileError = await validateReferenceFile(file);
  if (fileError) return { ok: false, message: fileError };

  const normalized = await normalizeImage(file);
  if ("error" in normalized) return { ok: false, message: normalized.error };
  const id = crypto.randomUUID();
  const analysis = await analyzeReferenceBlob(id, normalized.image);
  if (!analysis.ok) return analysis;

  const label = file.name.replace(/\.[^.]+$/, "").trim().slice(0, 80) || "내 레퍼런스";
  return { ok: true, entry: { id, label, createdAt, image: normalized.image, analysis: analysis.reference } };
}
