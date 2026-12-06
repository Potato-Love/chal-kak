import type { CaptureResult, MatchSnapshot } from "../../types/capture";
import type { PoseData } from "../../types/pose";
import type { FrameAnalysis, ReferenceSelection } from "../../types/reference";
import { estimateCaptureFace } from "../../lib/mediapipe/capture-face";
import { guideFrame, poseInOutputFrame } from "../composition/composition-matcher";
import { adaptiveCapturePolicy, autoFrameAlignment, evaluateAdaptiveMatch, faceCompositionDistance, stableAdaptiveFrame } from "../guidance/adaptive-match";
import { bodyCompositionDistance } from "../guidance/guidance-engine";
import { faceDirectionsMatch } from "../orientation/face-direction";
import { compareOrientation } from "../orientation/orientation-analyzer";
import { analyzeBody3D } from "../pose/body-local-3d-comparator";
import { autoShootPolicy, isCaptureReady, type CaptureAlignment, type AutoStopReason } from "./auto-shoot";
import { estimateCaptureSharpness } from "./sharpness";

const jpegQuality = 0.95;

export function canCapture(video: HTMLVideoElement | null): video is HTMLVideoElement {
  return !!video && !video.paused && !video.ended && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;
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

function waitForNewFrame(video: HTMLVideoElement, time: number, deadline: number, signal: AbortSignal) {
  return new Promise<boolean>(resolve => {
    let timer: ReturnType<typeof setTimeout>;
    let frameCallback: number | undefined;
    function finish(ready: boolean) {
      clearTimeout(timer);
      clearTimeout(expiry);
      if (frameCallback !== undefined) video.cancelVideoFrameCallback(frameCallback);
      signal.removeEventListener("abort", abort);
      resolve(ready);
    }
    const abort = () => finish(false);
    const isActive = () => !signal.aborted && !document.hidden && canCapture(video) && performance.now() < deadline;
    function poll() {
      if (!isActive()) return finish(false);
      if (video.currentTime !== time) return finish(true);
      timer = setTimeout(poll, 25);
    }
    signal.addEventListener("abort", abort, { once: true });
    const expiry = setTimeout(abort, Math.max(0, deadline - performance.now()));
    timer = setTimeout(() => {
      if (!isActive()) return finish(false);
      if (typeof video.requestVideoFrameCallback === "function") {
        frameCallback = video.requestVideoFrameCallback(() => {
          frameCallback = undefined;
          poll();
        });
      } else {
        poll();
      }
    }, 100);
  });
}

export type ShutterCheck = (match: ReturnType<typeof evaluateAdaptiveMatch>, analysis?: FrameAnalysis) =>
  CaptureAlignment | "near-movement";

export async function capturePhoto({
  video, selection, signal, capturedAtMs, analyze, acceptFrame, analyzeFrame, acceptAnalysis, shutterCheck, onShutterRetry, onRejected,
}: {
  video: HTMLVideoElement;
  selection: ReferenceSelection;
  signal: AbortSignal;
  capturedAtMs: number;
  analyze: (frame: HTMLCanvasElement) => PoseData | undefined;
  acceptFrame?: (match: ReturnType<typeof evaluateAdaptiveMatch>, pose?: PoseData) => boolean;
  analyzeFrame?: (frame: HTMLCanvasElement) => FrameAnalysis | undefined;
  shutterCheck?: ShutterCheck;
  onRejected?: (reason: AutoStopReason) => void;
  onShutterRetry?: (waiting: boolean) => void;
  acceptAnalysis?: (match: ReturnType<typeof evaluateAdaptiveMatch>, analysis?: FrameAnalysis) => boolean;
}): Promise<CaptureResult | undefined> {
  if (signal.aborted) return;
  if (!canCapture(video)) throw new Error("Camera frame unavailable");

  const frame = document.createElement("canvas");
  frame.width = video.videoWidth;
  frame.height = video.videoHeight;
  const frameContext = contextFor(frame);
  const { reference, mode } = selection;
  const automatic = !!(acceptFrame || acceptAnalysis || shutterCheck);
  const deadline = performance.now() + adaptiveCapturePolicy.eyeRetryMs;
  let frameAtMs = capturedAtMs;
  let previous: FrameAnalysis | undefined;
  let previousAt = performance.now();
  let retryReason: AutoStopReason | undefined;
  let preferExactUntil: number | undefined;
  let captureMatch: MatchSnapshot["captureMatch"];
  let analysis: FrameAnalysis | undefined;
  let match: ReturnType<typeof evaluateAdaptiveMatch>;
  const reject = (reason: AutoStopReason): undefined => {
    if (!signal.aborted && !document.hidden) onRejected?.(reason);
    return undefined;
  };
  while (true) {
    const videoTime = video.currentTime;
    const startedAt = performance.now();
    frameContext.drawImage(video, 0, 0);
    analysis = analyzeFrame ? analyzeFrame(frame) : { pose: analyze(frame) };
    match = evaluateAdaptiveMatch(selection, analysis);
    if (signal.aborted || (automatic && document.hidden)) return;
    if (automatic && (analysis?.multipleSubjects || performance.now() - startedAt >= adaptiveCapturePolicy.maxSampleGapMs)) {
      return reject("analysis");
    }
    if (acceptFrame && !acceptFrame(match, analysis?.pose)) return;
    if (acceptAnalysis && !acceptAnalysis(match, analysis)) return;

    const verdict = shutterCheck?.(match, analysis) ?? "matched";
    if (verdict !== "near-movement" && verdict !== "near" && !isCaptureReady(verdict)) return reject(verdict);
    if (previous && (!analysis || startedAt - previousAt >= adaptiveCapturePolicy.maxSampleGapMs)) return reject("analysis");
    let retryMovement = verdict === "near-movement";
    if (previous && analysis && !stableAdaptiveFrame(selection, previous, analysis)) {
      if (!shutterCheck || !stableAdaptiveFrame(selection, previous, analysis, autoShootPolicy.nearMatchMultiplier)) {
        return reject("movement");
      }
      retryMovement = true;
    }
    const alignment = shutterCheck && autoFrameAlignment(selection, match);
    if (alignment === "analysis" || alignment === "alignment") return reject(alignment);
    const needsAlignment = verdict === "near" || alignment === "near";
    const needsEyes = automatic && match.settings.eyes && match.eyes !== "matched";
    let waitingFor: AutoStopReason | undefined = retryMovement ? "movement" : needsAlignment ? "alignment" : needsEyes ? "eyes" : undefined;
    const now = performance.now();
    if (automatic && now >= deadline) return reject(waitingFor ?? retryReason ?? "analysis");
    if (!waitingFor && alignment === "acceptable") {
      preferExactUntil ??= now + autoShootPolicy.preferExactMs;
      if (now < preferExactUntil) waitingFor = "alignment";
      else captureMatch = "acceptable";
    }
    if (!waitingFor) {
      if (previous) onShutterRetry?.(false);
      break;
    }
    onShutterRetry?.(true);
    previous = analysis;
    previousAt = startedAt;
    retryReason = waitingFor;
    const freshUntil = startedAt + adaptiveCapturePolicy.maxSampleGapMs;
    if (!await waitForNewFrame(video, videoTime, Math.min(deadline, freshUntil), signal)) {
      return reject(canCapture(video) && deadline <= freshUntil ? retryReason : "analysis");
    }
    if (video.videoWidth !== frame.width || video.videoHeight !== frame.height) return reject("analysis");
    frameAtMs = Date.now();
  }
  const pose = analysis?.multipleSubjects ? undefined : analysis?.pose;
  const { status, poseAssessment, compositionAssessment } = match;

  const output = document.createElement("canvas");
  // Keep the preview crop and the source frame’s horizontal orientation.
  const unit = Math.floor(Math.min(frame.width / 3, frame.height / 4));
  if (unit < 1) throw new Error("Camera frame too small");
  output.width = unit * 3;
  output.height = unit * 4;
  const scale = Math.min(frame.width / guideFrame.width, frame.height / guideFrame.height);
  const cropWidth = guideFrame.width * scale;
  const cropHeight = guideFrame.height * scale;
  const context = contextFor(output);
  context.drawImage(
    frame, (frame.width - cropWidth) / 2, (frame.height - cropHeight) / 2,
    cropWidth, cropHeight, 0, 0, output.width, output.height,
  );

  const visiblePose = poseInOutputFrame(pose);
  const direction = reference.kind === "face-only"
    ? { torso: "unavailable" as const, head: "unavailable" as const }
    : compareOrientation(reference.pose, visiblePose, undefined, reference.scope);
  const sizeDelta = mode === "full-composition" && match.composition === "not-matched"
    ? match.body ? bodyCompositionDistance(match.body, direction) : faceCompositionDistance(match)
    : undefined;
  const snapshot: MatchSnapshot = structuredClone({
    referenceId: reference.id,
    mode,
    capturedAtMs: frameAtMs,
    mirrored: false,
    status,
    ...(captureMatch && { captureMatch }),
    scope: match.scope,
    missingJoints: match.missing,
    pose: poseAssessment.status === "available" ? {
      status: "available", result: {
        matched: poseAssessment.result.matched,
        jointErrors: poseAssessment.result.jointErrors,
        segmentErrors: poseAssessment.result.segmentErrors,
        measurements: poseAssessment.result.measurements,
      },
    } : poseAssessment,
    composition: mode === "full-composition" ? compositionAssessment : undefined,
    framing: mode === "full-composition" ? { targetBounds: match.targetBounds, currentBounds: match.currentBounds, sizeDelta } : undefined,
    face: reference.face ? {
      kind: reference.kind ?? "hybrid", settings: match.settings, axes: match.axes,
      direction: match.faceDirection, eyes: match.eyes, targetEyes: match.targetEyes, currentEyes: match.currentEyes,
    } : undefined,
  });
  const sharpness = estimateCaptureSharpness(output, match.currentBounds);
  const spatial = reference.kind === "face-only" ? undefined : analyzeBody3D(reference.pose, visiblePose, reference.scope);
  const [photo, face] = await Promise.all([
    encodeJpeg(output),
    reference.face
      ? Promise.resolve({ direction: undefined, eyes: match.currentEyes === "closed" || match.currentEyes === "open"
        ? match.currentEyes : "unavailable" as const })
      : estimateCaptureFace(frame, visiblePose, !!reference.faceDirection, signal),
  ]);
  if (signal.aborted) return;
  const faceMatched = reference.scope?.kind !== "single-limb" && reference.faceDirection && face.direction
    ? faceDirectionsMatch(reference.faceDirection, face.direction) : undefined;
  const head = faceMatched === undefined ? direction.head : faceMatched ? "matched" : "not-matched";
  return { photo, snapshot: { ...snapshot, diagnostics: {
    ...direction, head, bodyLocal3D: spatial?.status ?? "unavailable", spatial, eyes: face.eyes, sharpness,
  } } };
}
