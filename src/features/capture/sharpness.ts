import type { SharpnessStatus } from "../../types/capture-diagnostics";
import type { CompositionData } from "../../types/pose";

const sampleSize = 160;
const minContrast = 16;
const softnessThreshold = 70;

export function classifySharpness({ width, height, data }: Pick<ImageData, "width" | "height" | "data">): SharpnessStatus {
  if (width < 3 || height < 3 || data.length !== width * height * 4) return "unavailable";
  const gray = new Float32Array(width * height);
  let minimum = 255;
  let maximum = 0;
  for (let pixel = 0; pixel < gray.length; pixel++) {
    const i = pixel * 4;
    const value = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    gray[pixel] = value;
    minimum = Math.min(value, minimum);
    maximum = Math.max(value, maximum);
  }
  if (maximum - minimum < minContrast) return "unavailable";

  let sum = 0;
  let squares = 0;
  const count = (width - 2) * (height - 2);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const edge = gray[i - width] + gray[i + width] + gray[i - 1] + gray[i + 1] - 4 * gray[i];
      sum += edge;
      squares += edge * edge;
    }
  }
  const variance = squares / count - (sum / count) ** 2;
  return variance < softnessThreshold ? "soft" : "clear";
}

export function estimateCaptureSharpness(
  output: HTMLCanvasElement,
  subject: CompositionData | undefined,
  mirror: boolean,
): SharpnessStatus {
  if (!subject) return "unavailable";
  const { bounds } = subject;
  const width = (bounds.right - bounds.left) * output.width;
  const height = (bounds.bottom - bounds.top) * output.height;
  if (width < 40 || height < 60) return "unavailable";

  try {
    const crop = document.createElement("canvas");
    const scale = Math.min(1, sampleSize / Math.max(width, height));
    crop.width = Math.round(width * scale);
    crop.height = Math.round(height * scale);
    const context = crop.getContext("2d", { willReadFrequently: true });
    if (!context) return "unavailable";
    const left = (mirror ? 1 - bounds.right : bounds.left) * output.width;
    context.drawImage(output, left, bounds.top * output.height, width, height, 0, 0, crop.width, crop.height);
    return classifySharpness(context.getImageData(0, 0, crop.width, crop.height));
  } catch {
    return "unavailable";
  }
}
