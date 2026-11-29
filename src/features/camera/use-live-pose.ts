"use client";

import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import type { PoseLandmarker } from "@mediapipe/tasks-vision";
import type { PoseData } from "../../types/pose";
import { createPoseLandmarker } from "../../lib/mediapipe/pose-landmarker";

type LivePose =
  | { phase: "loading" | "error" }
  | { phase: "tracking"; pose?: PoseData };

export function useLivePose(
  videoRef: RefObject<HTMLVideoElement | null>,
  onSample: (pose: PoseData | undefined, sampledAt: number) => void,
) {
  const [result, setResult] = useState<LivePose>({ phase: "loading" });
  const analyze = useRef<(frame: HTMLCanvasElement) => PoseData | undefined>(null);
  const reportSample = useEffectEvent(onSample);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let detector: PoseLandmarker | undefined;
    let disposed = false;
    let animation = 0;
    let lastVideoTime = -1;
    let lastSampleAt = -Infinity;
    let lastInferenceAt = -Infinity;

    function detect(
      source: HTMLVideoElement | HTMLCanvasElement,
      width: number,
      height: number,
      now: number,
    ) {
      if (!detector) return;
      lastInferenceAt = Math.max(now, lastInferenceAt + 1);
      try {
        const detected = detector.detectForVideo(source, lastInferenceAt);
        const landmarks = detected.landmarks[0];
        return landmarks ? { frame: { width, height }, landmarks, worldLandmarks: detected.worldLandmarks[0] } : undefined;
      } catch {
        detector.close();
        detector = undefined;
        setResult({ phase: "error" });
        reportSample(undefined, now);
      }
    }

    analyze.current = frame => {
      if (disposed || document.hidden) return;
      return detect(frame, frame.width, frame.height, performance.now());
    };

    function tick(now: number) {
      if (disposed || document.hidden || !detector || !video) return;
      if (now - lastSampleAt >= 100 && !video.paused && !video.ended && video.readyState >= 2 &&
          video.videoWidth > 0 && video.videoHeight > 0 && video.currentTime !== lastVideoTime) {
        lastSampleAt = now;
        lastVideoTime = video.currentTime;
        const pose = detect(video, video.videoWidth, video.videoHeight, now);
        if (!detector) return;
        setResult({ phase: "tracking", pose });
        reportSample(pose, now);
      }
      animation = requestAnimationFrame(tick);
    }

    function onVisibilityChange() {
      cancelAnimationFrame(animation);
      if (!detector) return;
      if (document.hidden) {
        clearPose();
      } else {
        lastVideoTime = -1;
        animation = requestAnimationFrame(tick);
      }
    }

    function clearPose() {
      if (detector) setResult({ phase: "tracking" });
      reportSample(undefined, performance.now());
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    video.addEventListener("pause", clearPose);
    video.addEventListener("ended", clearPose);
    void Promise.resolve().then(async () => {
      if (disposed) return;
      const opened = await createPoseLandmarker("VIDEO", 1);
      if (disposed) {
        opened.close();
        return;
      }
      detector = opened;
      if (!document.hidden) animation = requestAnimationFrame(tick);
    }).catch(() => {
      if (!disposed) setResult({ phase: "error" });
    });
    return () => {
      disposed = true;
      analyze.current = null;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      video.removeEventListener("pause", clearPose);
      video.removeEventListener("ended", clearPose);
      cancelAnimationFrame(animation);
      detector?.close();
    };
  }, [videoRef]);

  return { result, analyze };
}
