import type { CaptureResult, MatchSnapshot } from "../../types/capture";
import type { PoseData } from "../../types/pose";
import type { ReferenceSelection } from "../../types/reference";
import { estimateCaptureFace } from "../../lib/mediapipe/capture-face";
import { guideFrame, poseInOutputFrame } from "../composition/composition-matcher";
import { evaluateLiveMatch } from "../guidance/live-match";
import { compareOrientation } from "../orientation/orientation-analyzer";
import { compareBodyLocal3D } from "../pose/body-local-3d-comparator";
import { estimateCaptureSharpness } from "./sharpness";

const jpegQuality = 0.95;

export function canCapture(video: HTMLVideoElement | null): video is HTMLVideoElement {
  return !!video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;
}

function contextFor(canvas: HTMLCanvasElement) {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas unavailable");
  return context;
}

function encodeJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(photo => {
      if (photo?.size && photo.type === "image/jpeg") resolve(photo);
      else reject(new Error("JPEG encoding failed"));
    }, "image/jpeg", jpegQuality);
  });
}

export async function capturePhoto({
  video, selection, mirror, signal, capturedAtMs, analyze, acceptFrame,
}: {
  video: HTMLVideoElement;
  selection: ReferenceSelection;
  mirror: boolean;
  signal: AbortSignal;
  capturedAtMs: number;
  analyze: (frame: HTMLCanvasElement) => PoseData | undefined;
  acceptFrame?: (match: ReturnType<typeof evaluateLiveMatch>, pose?: PoseData) => boolean;
}): Promise<CaptureResult | undefined> {
  if (signal.aborted) return;
  if (!canCapture(video)) throw new Error("Camera frame unavailable");

  const frame = document.createElement("canvas");
  frame.width = video.videoWidth;
  frame.height = video.videoHeight;
  contextFor(frame).drawImage(video, 0, 0);

  const { reference, mode } = selection;
  const pose = analyze(frame);
  const match = evaluateLiveMatch(reference, pose, mode);
  if (acceptFrame && !acceptFrame(match, pose)) return;
  const { status, poseAssessment, compositionAssessment } = match;

  const output = document.createElement("canvas");
  // Match the centered object-fit: cover preview without upscaling.
  const unit = Math.floor(Math.min(frame.width / 3, frame.height / 4));
  if (unit < 1) throw new Error("Camera frame too small");
  output.width = unit * 3;
  output.height = unit * 4;
  const scale = Math.min(frame.width / guideFrame.width, frame.height / guideFrame.height);
  const cropWidth = guideFrame.width * scale;
  const cropHeight = guideFrame.height * scale;
  const context = contextFor(output);
  if (mirror) {
    context.translate(output.width, 0);
    context.scale(-1, 1);
  }
  context.drawImage(
    frame, (frame.width - cropWidth) / 2, (frame.height - cropHeight) / 2,
    cropWidth, cropHeight, 0, 0, output.width, output.height,
  );

  const snapshot: MatchSnapshot = structuredClone({
    referenceId: reference.id,
    mode,
    capturedAtMs,
    mirrored: mirror,
    status,
    scope: match.scope,
    missingJoints: match.missing,
    pose: poseAssessment.status === "available" ? {
      status: "available", result: {
        matched: poseAssessment.result.matched,
        jointErrors: poseAssessment.result.jointErrors,
        segmentErrors: poseAssessment.result.segmentErrors,
      },
    } : poseAssessment,
    composition: mode === "full-composition" ? compositionAssessment : undefined,
  });
  const sharpness = estimateCaptureSharpness(output, match.currentBounds, mirror);
  const visiblePose = poseInOutputFrame(pose);
  const bodyLocal3D = visiblePose
    ? compareBodyLocal3D(reference.pose, visiblePose, reference.scope?.joints)
    : "unavailable";
  const [photo, face] = await Promise.all([
    encodeJpeg(output),
    estimateCaptureFace(frame, visiblePose, !!reference.faceDirection, signal),
  ]);
  if (signal.aborted) return;
  const direction = compareOrientation(reference.pose, visiblePose, { reference: reference.faceDirection, current: face.direction });
  return { photo, snapshot: { ...snapshot, diagnostics: { ...direction, bodyLocal3D, eyes: face.eyes, sharpness } } };
}
