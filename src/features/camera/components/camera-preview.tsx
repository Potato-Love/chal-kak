"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { CaptureResult } from "../../../types/capture";
import type { PoseData } from "../../../types/pose";
import type { ReferenceSelection } from "../../../types/reference";
import { canCapture, capturePhoto } from "../../capture/capture-controller";
import { isPoseStable } from "../../capture/auto-shoot";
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

export function CameraPreview({ selection, onCapture }: {
  selection: ReferenceSelection;
  onCapture: (result: CaptureResult) => void;
}) {
  const [mirror, setMirror] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const analysisRef = useRef<((frame: HTMLCanvasElement) => PoseData | undefined) | null>(null);
  const pendingCapture = useRef<{ controller: AbortController; automatic: boolean } | null>(null);
  const autoRequested = useRef(false);
  const [autoEnabled, setAutoEnabled] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState(false);
  const [cameraRequest, setCameraRequest] = useState<CameraRequest>({ facing: "environment" });
  const [status, setStatus] = useState<
    { kind: "requesting" } | { kind: "ready"; camera: ActiveCamera; restored: boolean } | { kind: "error"; message: string }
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
      if (document.hidden) cancelPendingAuto();
    };
    const onHistory = () => {
      autoRequested.current = false;
      setAutoEnabled(false);
      cancelPendingAuto();
    };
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
      setStatus({ kind: "ready", camera: opened.camera, restored: opened.restored });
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
      window.removeEventListener("pagehide", stop);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("popstate", onHistory);
      document.removeEventListener("visibilitychange", onVisibility);
      track?.removeEventListener("ended", onTrackEnded);
      stop();
    };
  }, [cameraRequest]);

  function requestAuto(enabled: boolean) {
    autoRequested.current = enabled;
    setAutoEnabled(enabled);
  }

  function switchCamera() {
    if (status.kind !== "ready" || pendingCapture.current) return;
    const facing = status.camera.facing ?? (status.restored ? cameraRequest.previous?.facing : undefined) ?? cameraRequest.facing;
    requestAuto(false);
    setCaptureError(false);
    setStatus({ kind: "requesting" });
    setCameraRequest({
      facing: facing === "user" ? "environment" : "user",
      previous: { ...status.camera, facing },
    });
  }

  async function takePhoto(capturedAtMs: number, autoPose?: PoseData) {
    if (pendingCapture.current || status.kind !== "ready" || document.hidden) return;
    const video = videoRef.current;
    if (autoPose && (!autoRequested.current || !video || video.paused || video.ended)) return;
    if (!canCapture(video)) {
      if (!autoPose) setCaptureError(true);
      return;
    }

    if (!autoPose) requestAuto(false);
    const controller = new AbortController();
    pendingCapture.current = { controller, automatic: !!autoPose };
    setCapturing(true);
    setCaptureError(false);
    try {
      const result = await capturePhoto({
        video, selection, mirror, signal: controller.signal, capturedAtMs,
        analyze: frame => analysisRef.current?.(frame),
        acceptFrame: autoPose ? (match, pose) =>
          match.status === "matched" && !!match.currentBounds && !!pose && isPoseStable(autoPose, pose)
          : undefined,
      });
      if (controller.signal.aborted) return;
      if (result) {
        onCapture(result);
        return;
      }
      pendingCapture.current = null;
      setCapturing(false);
    } catch {
      if (!controller.signal.aborted) {
        pendingCapture.current = null;
        setCapturing(false);
        setCaptureError(true);
        if (autoPose) requestAuto(false);
      }
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-4 px-6 py-12">
      <h1 className="text-2xl font-semibold">카메라</h1>
      <div style={{ position: "relative", aspectRatio: "3 / 4", overflow: "hidden", background: "#111" }} className="rounded-lg">
        <video
          ref={videoRef}
          aria-label="카메라 미리보기"
          style={{ display: "block", width: "100%", height: "100%", objectFit: "cover", transform: mirror ? "scaleX(-1)" : undefined }}
          muted
          autoPlay
          playsInline
        />
        {status.kind === "ready" && (
          <CameraGuide
            videoRef={videoRef}
            selection={selection}
            mirror={mirror}
            analysisRef={analysisRef}
            autoEnabled={autoEnabled && !capturing}
            onAutoCapture={pose => { void takePhoto(Date.now(), pose); }}
          />
        )}
      </div>
      {status.kind === "ready" && (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={capturing} onClick={switchCamera} className="rounded border px-3 py-2">
            전·후면 전환
          </button>
          <button type="button" aria-pressed={mirror} disabled={capturing} onClick={() => setMirror(value => !value)} className="rounded border px-3 py-2">
            미리보기 좌우 반전
          </button>
          <button type="button" disabled={capturing} onClick={() => { void takePhoto(Date.now()); }} className="rounded bg-blue-700 px-4 py-2 font-medium text-white disabled:opacity-50">
            사진 촬영
          </button>
          <button
            type="button"
            aria-pressed={autoEnabled}
            disabled={capturing}
            onClick={() => requestAuto(!autoEnabled)}
            className="rounded border px-3 py-2 aria-pressed:bg-blue-700 aria-pressed:text-white"
          >
            자동 촬영 {autoEnabled ? "켜짐" : "꺼짐"}
          </button>
        </div>
      )}
      {status.kind === "ready" && status.restored && (
        <p role="status">반대 방향 카메라를 열 수 없어 이전 카메라로 돌아왔습니다.</p>
      )}
      {status.kind === "ready" && status.camera.facing && (
        <p className="text-sm">{status.camera.facing === "user" ? "전면 카메라" : "후면 카메라"}</p>
      )}
      {status.kind === "ready" && autoEnabled && !capturing && (
        <p className="text-sm">전신을 화면 안에 두고 자세를 잠시 유지해 주세요.</p>
      )}
      {capturing && <p role="status">촬영 결과를 준비하고 있습니다.</p>}
      {captureError && <p role="alert">사진을 만들지 못했습니다. 다시 촬영해 주세요.</p>}
      {status.kind === "requesting" && <p role="status">{cameraRequest.previous ? "카메라를 전환하고 있습니다." : "카메라 접근을 요청하고 있습니다."}</p>}
      {status.kind === "error" && (
        <>
          <p role="alert">{status.message}</p>
          <button type="button" className="self-start rounded border px-3 py-2" onClick={() => {
            setStatus({ kind: "requesting" });
            setCameraRequest(request => ({ ...request }));
          }}>
            다시 시도
          </button>
          {cameraRequest.previous && (
            <button type="button" className="self-start underline" onClick={() => {
              setStatus({ kind: "requesting" });
              setCameraRequest({ facing: cameraRequest.previous?.facing ?? "environment" });
            }}>
              이전 방향 카메라 사용
            </button>
          )}
        </>
      )}
      <Link href="/" replace onNavigate={() => {
        requestAuto(false);
        pendingCapture.current?.controller.abort();
        pendingCapture.current = null;
      }} className="self-start underline">
        레퍼런스 바꾸기
      </Link>
    </main>
  );
}
