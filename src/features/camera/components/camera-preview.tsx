"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { CaptureResult } from "../../../types/capture";
import type { FrameAnalysis, ReferenceSelection } from "../../../types/reference";
import { autoShootPolicy, isCaptureReady, type AutoStopReason } from "../../capture/auto-shoot";
import { canCapture, capturePhoto, type ShutterCheck } from "../../capture/capture-controller";
import { adaptiveCapturePolicy, autoFrameAlignment, evaluateAdaptiveMatch, faceComparisonSettings, stableAdaptiveFrame } from "../../guidance/adaptive-match";
import { useVoiceGuidance } from "../../guidance/voice-guidance";
import { CameraGuide } from "./camera-guide";
import { openCameraPreview, type ActiveCamera, type CameraRequest } from "../camera-controller";

function cameraMessage(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError" || error.name === "SecurityError") {
      return "카메라 접근이 차단되었습니다. 브라우저 설정에서 권한을 허용한 뒤 다시 시도해 주세요.";
    }
    if (error.name === "NotFoundError" || error.name === "OverconstrainedError") return "사용할 수 있는 카메라를 찾지 못했습니다.";
    if (error.name === "NotReadableError") return "카메라를 사용할 수 없습니다. 다른 앱이 카메라를 사용 중인지 확인해 주세요.";
  }
  return "카메라를 열지 못했습니다. 다시 시도해 주세요.";
}

interface PendingCapture {
  controller: AbortController;
  automatic: boolean;
  checkRetry?: (analysis?: FrameAnalysis, sampledAt?: number) => AutoStopReason | undefined;
}

export function CameraPreview({ selection, onModeChange, onFaceSettingsChange, onCapture }: {
  selection: ReferenceSelection;
  onModeChange: (mode: ReferenceSelection["mode"]) => void;
  onFaceSettingsChange: (settings: NonNullable<ReferenceSelection["faceSettings"]>) => void;
  onCapture: (result: CaptureResult) => void;
}) {
  const [previewMirror, setPreviewMirror] = useState(false);
  const [autoRejected, setAutoRejected] = useState<AutoStopReason>();
  const rejectionTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    function resetNotice() {
      clearTimeout(rejectionTimer.current);
      setAutoRejected(undefined);
    }
    window.addEventListener("pagehide", resetNotice);
    document.addEventListener("visibilitychange", resetNotice);
    return () => {
      clearTimeout(rejectionTimer.current);
      window.removeEventListener("pagehide", resetNotice);
      document.removeEventListener("visibilitychange", resetNotice);
    };
  }, []);
  const [guidancePaused, setGuidancePaused] = useState(false);
  const voice = useVoiceGuidance();
  const videoRef = useRef<HTMLVideoElement>(null);
  const analysisRef = useRef<((frame: HTMLCanvasElement) => FrameAnalysis | undefined) | null>(null);
  const pendingCapture = useRef<PendingCapture | null>(null);
  const [autoEnabled, setAutoEnabled] = useState(true);
  const autoRequested = useRef(autoEnabled);
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState(false);
  const [cameraRequest, setCameraRequest] = useState<CameraRequest>({ facing: "environment" });
  const [status, setStatus] = useState<
    { kind: "requesting" } |
    { kind: "ready" | "awaiting-playback"; camera: ActiveCamera; restored: boolean; playbackError?: boolean } |
    { kind: "error"; message: string }
  >({ kind: "requesting" });

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const controller = new AbortController();
    let track: MediaStreamTrack | undefined;
    const stop = () => {
      controller.abort();
      pendingCapture.current?.controller.abort();
      pendingCapture.current = null;
    };
    const onTrackEnded = () => {
      stop();
      autoRequested.current = false;
      setAutoEnabled(false);
      setCapturing(false);
      setStatus({ kind: "error", message: "카메라 연결이 끊겼습니다. 다시 시도해 주세요." });
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        autoRequested.current = false;
        setAutoEnabled(false);
        setCapturing(false);
        setStatus({ kind: "error", message: "카메라 미리보기가 종료되었습니다. 다시 시도해 주세요." });
      }
    };
    const cancelPendingAuto = () => {
      const pending = pendingCapture.current;
      if (!pending?.automatic) return;
      pending.controller.abort();
      pendingCapture.current = null;
      setCapturing(false);
    };
    const onVisibility = () => {
      if (document.hidden) {
        cancelPendingAuto();
      } else if (track && (!video.srcObject || video.ended)) {
        onTrackEnded();
      } else if (video.paused) {
        autoRequested.current = false;
        setAutoEnabled(false);
        setStatus(current => current.kind === "ready"
          ? { ...current, kind: "awaiting-playback" }
          : current);
      }
    };
    const onHistory = () => {
      autoRequested.current = false;
      setAutoEnabled(false);
      pendingCapture.current?.controller.abort();
      pendingCapture.current = null;
      setCapturing(false);
    };
    video.addEventListener("pause", cancelPendingAuto);
    video.addEventListener("ended", cancelPendingAuto);
    window.addEventListener("pagehide", stop);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("popstate", onHistory);
    document.addEventListener("visibilitychange", onVisibility);
    void Promise.resolve().then(() => {
      if (controller.signal.aborted) return;
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new DOMException("Camera unavailable", "NotSupportedError");
      }
      return openCameraPreview(video, controller.signal, navigator.mediaDevices, cameraRequest);
    }).then(opened => {
      if (!opened || controller.signal.aborted) return;
      track = opened.stream.getVideoTracks()[0];
      track?.addEventListener("ended", onTrackEnded);
      if (track?.readyState === "ended") {
        onTrackEnded();
        return;
      }
      setStatus({
        kind: opened.awaitingPlayback ? "awaiting-playback" : "ready",
        camera: opened.camera, restored: opened.restored,
      });
    }).catch(error => {
      if (!controller.signal.aborted) {
        setStatus({
          kind: "error",
          message: error instanceof DOMException && error.name === "NotSupportedError"
            ? "카메라를 사용하려면 HTTPS 또는 localhost에서 지원되는 브라우저로 접속해 주세요."
            : cameraMessage(error),
        });
      }
    });
    return () => {
      video.removeEventListener("pause", cancelPendingAuto);
      video.removeEventListener("ended", cancelPendingAuto);
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("popstate", onHistory);
      document.removeEventListener("visibilitychange", onVisibility);
      track?.removeEventListener("ended", onTrackEnded);
      stop();
    };
  }, [cameraRequest]);

  function clearAutoNotice() {
    clearTimeout(rejectionTimer.current);
    setAutoRejected(undefined);
  }

  function requestAuto(enabled: boolean) {
    if (!enabled) clearAutoNotice();
    autoRequested.current = enabled;
    setAutoEnabled(enabled);
  }

  async function startPreview() {
    const video = videoRef.current;
    if (status.kind !== "awaiting-playback" || !video?.srcObject) return;
    const stream = video.srcObject;
    try {
      await video.play();
      if (video.srcObject === stream) {
        setStatus(current => current === status ? { ...status, kind: "ready" } : current);
      }
    } catch {
      setStatus(current => current === status
        ? { ...status, playbackError: true }
        : current);
    }
  }

  function switchCamera() {
    if (status.kind !== "ready" || pendingCapture.current) return;
    const facing = status.camera.facing ?? (status.restored ? cameraRequest.previous?.facing : undefined) ?? cameraRequest.facing;
    clearAutoNotice();
    voice.stop();
    setCaptureError(false);
    setStatus({ kind: "requesting" });
    setCameraRequest({
      facing: facing === "user" ? "environment" : "user",
      previous: { ...status.camera, facing },
    });
  }

  async function takePhoto(capturedAtMs: number, automatic?: { sample: FrameAnalysis; anchor: FrameAnalysis }) {
    if (pendingCapture.current || status.kind !== "ready" || document.hidden) return;
    const video = videoRef.current;
    if (automatic && (!autoRequested.current || !video || video.paused || video.ended)) return;
    if (!canCapture(video)) {
      if (!automatic) setCaptureError(true);
      return;
    }

    if (!automatic) requestAuto(false);
    else setAutoRejected(undefined);
    const controller = new AbortController();
    const pending: PendingCapture = { controller, automatic: !!automatic };
    let rejection: AutoStopReason = "analysis";
    const shutterCheck: ShutterCheck | undefined = automatic ? (match, analysis) => {
      if (!analysis) return "analysis";
      const alignment = autoFrameAlignment(selection, match);
      if (!isCaptureReady(alignment) && alignment !== "near") return alignment;
      const stable = (factor: number) => stableAdaptiveFrame(selection, automatic.sample, analysis, factor) &&
        stableAdaptiveFrame(selection, automatic.anchor, analysis, factor);
      if (isCaptureReady(alignment) && stable(1)) return alignment;
      return stable(autoShootPolicy.nearMatchMultiplier) ? (alignment === "near" ? "near" : "near-movement") : "movement";
    } : undefined;
    pendingCapture.current = pending;
    setCapturing(true);
    setCaptureError(false);
    try {
      const result = await capturePhoto({
        video, selection, signal: controller.signal, capturedAtMs,
        analyze: frame => analysisRef.current?.(frame)?.pose,
        analyzeFrame: frame => analysisRef.current?.(frame),
        shutterCheck,
        onRejected: reason => { rejection = reason; },
        onShutterRetry: waiting => {
          pending.checkRetry = waiting && shutterCheck ? (analysis, sampledAt) => {
            if (sampledAt === undefined || performance.now() - sampledAt >= adaptiveCapturePolicy.maxSampleGapMs) return "analysis";
            const check = shutterCheck(evaluateAdaptiveMatch(selection, analysis), analysis);
            return check === "near-movement" || isCaptureReady(check) || check === "near" ? undefined : check;
          } : undefined;
        },
      });
      if (controller.signal.aborted) return;
      if (result) {
        onCapture(result);
        return;
      }
      pendingCapture.current = null;
      setCapturing(false);
      if (automatic) announceAutoRejection(rejection);
    } catch {
      if (!controller.signal.aborted) {
        pendingCapture.current = null;
        setCapturing(false);
        setCaptureError(true);
        if (automatic) requestAuto(false);
      }
    }
  }

  function announceAutoRejection(reason: AutoStopReason) {
    if (!autoRequested.current) return;
    setAutoRejected(reason);
    clearTimeout(rejectionTimer.current);
    rejectionTimer.current = setTimeout(() => setAutoRejected(undefined), 1_800);
  }

  function observeShutterRetry(analysis?: FrameAnalysis, sampledAt?: number) {
    const pending = pendingCapture.current;
    const reason = pending?.checkRetry?.(analysis, sampledAt);
    if (!pending || !reason) return;
    pending.controller.abort();
    pendingCapture.current = null;
    setCapturing(false);
    announceAutoRejection(reason);
  }

  function leaveCamera() {
    requestAuto(false);
    pendingCapture.current?.controller.abort();
    pendingCapture.current = null;
  }

  const ready = status.kind === "ready";
  const referenceLabel = selection.relation?.label ?? "선택한 레퍼런스";
  const face = selection.reference.face;
  const faceOnly = selection.reference.kind === "face-only";
  const faceSettings = faceComparisonSettings(selection);
  const canCompareDirection = !!face && Object.values(face.direction).some(Number.isFinite);
  const canCompareEyes = !!face && (face.eyes === "open" || face.eyes === "closed");

  function changeFaceSetting(setting: keyof typeof faceSettings, checked: boolean) {
    if (!ready || pendingCapture.current || (setting === "direction" && (faceOnly || !canCompareDirection)) ||
      (setting === "eyes" && !canCompareEyes)) return;
    clearAutoNotice();
    voice.stop();
    onFaceSettingsChange({ ...faceSettings, [setting]: checked });
  }

  return (
    <main className="mx-auto flex h-dvh min-h-0 w-full max-w-lg flex-col overflow-hidden bg-white text-neutral-900">
      <h1 className="sr-only">카메라</h1>
      <header className="flex shrink-0 items-center justify-between px-2 pb-1 pt-[max(0.25rem,env(safe-area-inset-top))]">
        <Link href="/" replace onNavigate={leaveCamera} aria-label="레퍼런스 라이브러리로 돌아가기" className={controlClass}>
          <CameraIcon name="back" />
        </Link>
        <div className="flex items-center gap-1">
          <button type="button" aria-label="음성 안내" aria-pressed={voice.enabled}
            disabled={capturing} className={controlClass} onClick={voice.toggle}>
            <CameraIcon name={voice.enabled ? "sound" : "mute"} />
          </button>
          <button type="button" aria-label="자동 촬영" aria-pressed={autoEnabled} disabled={!ready || capturing} className={controlClass} onClick={() => requestAuto(!autoEnabled)}>
            <CameraIcon name="timer" />
          </button>
          <button type="button" aria-label="시각 가이드" aria-pressed={!guidancePaused} disabled={!ready || capturing} className={controlClass} onClick={() => {
            if (pendingCapture.current) return;
            clearAutoNotice();
            voice.stop();
            setGuidancePaused(paused => !paused);
          }}>
            <CameraIcon name="guide" />
          </button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 items-center justify-center bg-neutral-900 [container-type:size]">
        <div className="relative aspect-[3/4] w-[min(100%,75cqh)] overflow-hidden bg-neutral-900">
        <video
          ref={videoRef}
          aria-label="카메라 미리보기"
          className={`block h-full w-full object-cover ${previewMirror ? "-scale-x-100" : ""}`}
          muted
          onPlaying={() => setStatus(current => current.kind === "awaiting-playback"
            ? { ...current, kind: "ready" }
            : current)}
          autoPlay
          playsInline
        />
        {status.kind === "ready" && (
          <CameraGuide
            key={`${selection.mode}:${faceSettings.direction}:${faceSettings.eyes}`}
            videoRef={videoRef}
            selection={selection}
            mirror={previewMirror}
            analysisRef={analysisRef}
            autoEnabled={autoEnabled && !capturing}
            paused={guidancePaused}
            voiceEnabled={voice.enabled}
            updateVoice={voice.update}
            stopVoice={voice.stop}
            capturing={capturing}
            autoRejected={autoRejected}
            onLiveAnalysis={observeShutterRetry}
            onAutoCapture={(sample, anchor) => { void takePhoto(Date.now(), { sample, anchor }); }}
          />
        )}
        {status.kind === "requesting" && (
          <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm font-medium text-white">
            <p role="status">{cameraRequest.previous ? "카메라를 전환하고 있습니다." : "카메라 접근을 요청하고 있습니다."}</p>
          </div>
        )}
        {(status.kind === "awaiting-playback" || status.kind === "error") && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-black/65 px-6 text-center text-white">
            {status.kind === "awaiting-playback" ? (
              <>
                {status.playbackError && <p role="alert">미리보기를 재생하지 못했습니다. 다시 시도해 주세요.</p>}
                <button type="button" className={retryClass} onClick={() => { void startPreview(); }}>카메라 미리보기 시작</button>
              </>
            ) : status.kind === "error" && (
              <>
                <p role="alert">{status.message}</p>
                <button type="button" className={retryClass} onClick={() => {
                  setStatus({ kind: "requesting" });
                  setCameraRequest(request => ({ ...request }));
                }}>다시 시도</button>
                {cameraRequest.previous && (
                  <button type="button" className="min-h-11 px-3 text-sm underline" onClick={() => {
                    setStatus({ kind: "requesting" });
                    setCameraRequest({ facing: cameraRequest.previous?.facing ?? "environment" });
                  }}>이전 방향 카메라 사용</button>
                )}
              </>
            )}
          </div>
        )}
        </div>
      </div>
      <section aria-label="촬영 조작" className="relative shrink-0 px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <div role="group" aria-label="촬영 모드" className="flex gap-1">
          {([["pose", "포즈"], ["full-composition", "포즈 · 구도"]] as const).map(([mode, label]) => (
            <button key={mode} type="button" aria-pressed={selection.mode === mode} disabled={!ready || capturing} onClick={() => {
              if (pendingCapture.current || selection.mode === mode) return;
              clearAutoNotice();
              voice.stop();
              onModeChange(mode);
            }} className="min-h-11 rounded-full px-4 text-sm font-semibold text-neutral-500 aria-pressed:bg-neutral-100 aria-pressed:text-neutral-900 disabled:opacity-50">
              {label}
            </button>
          ))}
        </div>
        {face && <fieldset className="mt-2 flex flex-wrap gap-x-4 text-sm text-neutral-700">
          <legend className="sr-only">얼굴 비교 설정</legend>
          <label className="flex min-h-11 items-center gap-2 has-disabled:text-neutral-500">
            <input type="checkbox" checked={faceSettings.direction}
              disabled={!ready || capturing || faceOnly || !canCompareDirection}
              onChange={event => changeFaceSetting("direction", event.target.checked)} className="size-4 accent-neutral-900" />
            얼굴 방향{faceOnly ? " (필수)" : !canCompareDirection ? " (분석 불가)" : ""}
          </label>
          <label className="flex min-h-11 items-center gap-2 has-disabled:text-neutral-500">
            <input type="checkbox" checked={faceSettings.eyes}
              disabled={!ready || capturing || !canCompareEyes}
              onChange={event => changeFaceSetting("eyes", event.target.checked)} className="size-4 accent-neutral-900" />
            눈 상태{!canCompareEyes ? " (비교 대상 아님)" : ""}
          </label>
        </fieldset>}
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 pt-4">
          <Link href="/" replace onNavigate={leaveCamera} aria-label={`레퍼런스 바꾸기 · ${referenceLabel}`} className="flex w-fit max-w-full flex-col items-center gap-1.5 text-xs font-medium text-neutral-600">
            <ReferenceThumbnail image={selection.previewImage} />
            레퍼런스
          </Link>
          <button type="button" aria-label="사진 촬영" disabled={!ready || capturing} onClick={() => { void takePhoto(Date.now()); }} className="grid size-[4.5rem] place-items-center rounded-full border-2 border-neutral-900 p-1 active:scale-95 disabled:opacity-40">
            <span className="size-full rounded-full bg-neutral-900" aria-hidden="true" />
          </button>
          <div className="flex justify-end gap-0.5">
            <button type="button" aria-label="미리보기 좌우 반전" aria-pressed={previewMirror} disabled={!ready || capturing} onClick={() => {
              if (pendingCapture.current) return;
              setPreviewMirror(value => !value);
            }} className={`${controlClass} flex-col gap-1 text-xs`}>
              <CameraIcon name="mirror" />
              미러
            </button>
            <button type="button" aria-label="전·후면 전환" disabled={!ready || capturing} onClick={switchCamera} className={`${controlClass} flex-col gap-1 text-xs`}>
              <CameraIcon name="switch" />
              전환
            </button>
          </div>
        </div>
        <div className="pointer-events-none absolute inset-x-4 bottom-full z-10 text-center text-sm text-white [&_p]:bg-black/75 [&_p]:px-2 [&_p]:py-1">
          {ready && status.restored && <p role="status">반대 방향 카메라를 열 수 없어 이전 카메라로 돌아왔습니다.</p>}
          {ready && status.camera.facing && (
            <p className="sr-only">{status.camera.facing === "user" ? "전면 카메라" : "후면 카메라"}</p>
          )}
          {ready && autoEnabled && !guidancePaused && !capturing && <p>{faceOnly
            ? "얼굴을 화면에 넣고 고개 방향을 잠시 유지해 주세요."
            : "레퍼런스에 보이는 부위를 화면에 넣고 자세를 잠시 유지해 주세요."}</p>}
          {capturing && <p role="status">촬영 결과를 준비하고 있습니다.</p>}
          {voice.failed && <p role="status">음성 안내를 재생할 수 없습니다. iPhone에서는 무음 모드를 확인해 주세요. 화면에서도 안내를 확인할 수 있습니다.</p>}
          {captureError && <p role="alert">사진을 만들지 못했습니다. 다시 촬영해 주세요.</p>}
        </div>
      </section>
    </main>
  );
}

const controlClass = "inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-neutral-600 hover:bg-neutral-100 aria-pressed:bg-neutral-200 aria-pressed:text-neutral-950 disabled:opacity-35";
const retryClass = "min-h-11 rounded-full bg-white px-5 text-sm font-semibold text-neutral-900";

const icons = {
  back: <path d="m14 6-6 6 6 6" />,
  sound: <path d="M11 5 6 9H3v6h3l5 4V5Zm4 4a5 5 0 0 1 0 6m3-9a9 9 0 0 1 0 12" />,
  mute: <path d="M11 5 6 9H3v6h3l5 4V5Zm4 5 5 5m0-5-5 5" />,
  timer: <><circle cx="12" cy="13" r="7" /><path d="M10 2h4m-2 7v4m5-5 2-2" /></>,
  guide: <path d="M8 4H5a1 1 0 0 0-1 1v3m12-4h3a1 1 0 0 1 1 1v3M4 16v3a1 1 0 0 0 1 1h3m12-4v3a1 1 0 0 1-1 1h-3" />,
  mirror: <path d="M4 7v10l5-5-5-5Zm16 0v10l-5-5 5-5ZM12 3v2m0 3v2m0 4v2m0 3v2" />,
  switch: <><path d="M6 8H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h9m4-11h1a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-1M6 8l3-3 3 3M9 5v5m9 9-3 3m3-3-3-3" /><circle cx="12" cy="13" r="2.5" /></>,
  reference: <><rect x="4" y="4" width="16" height="16" rx="2" /><circle cx="10" cy="9" r="1.5" /><path d="m5 17 4-4 3 3 3-4 4 5" /></>,
} satisfies Record<string, ReactNode>;

function CameraIcon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{icons[name]}</svg>;
}

function ReferenceThumbnail({ image }: { image?: ReferenceSelection["previewImage"] }) {
  const attachImage = useCallback((node: HTMLImageElement | null) => {
    if (!node || !image || typeof image === "string") return;
    const url = URL.createObjectURL(image);
    node.src = url;
    return () => URL.revokeObjectURL(url);
  }, [image]);

  return (
    <span className="relative grid h-[4.5rem] w-14 place-items-center overflow-hidden rounded-lg bg-neutral-100 text-neutral-500">
      <CameraIcon name="reference" />
      {image && (
        // The preview can reference a private image already loaded in this browser.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={typeof image === "string" ? image : undefined} ref={attachImage} alt="" className="absolute inset-0 size-full object-cover" onError={event => {
          event.currentTarget.hidden = true;
        }} />
      )}
    </span>
  );
}
