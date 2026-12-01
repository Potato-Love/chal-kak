"use client";

import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import type { FaceLandmarker, PoseLandmarker } from "@mediapipe/tasks-vision";
import type { FaceDirection, PoseData } from "../../types/pose";
import { createPoseLandmarker } from "../../lib/mediapipe/pose-landmarker";
import { createFaceContext, createFaceLandmarker, detectFaceDirection } from "../../lib/mediapipe/face-landmarker";
import {
  currentFaceDirection, faceSampleDue, faceSubject, observeFaceDirection, sameFaceSubject, type FaceTrackingState,
} from "../orientation/face-direction";
import { liveFrameAction } from "./live-frame-policy";

type LivePose =
  | { phase: "loading" | "error" | "waiting-frame" }
  | { phase: "tracking"; pose?: PoseData };

export function useLivePose(
  videoRef: RefObject<HTMLVideoElement | null>,
  analyzeFace: boolean,
  onSample: (sample: { pose?: PoseData; face?: FaceDirection; sampledAt: number } | null) => void,
) {
  const [result, setResult] = useState<LivePose>({ phase: "loading" });
  const analyze = useRef<(frame: HTMLCanvasElement) => PoseData | undefined>(null);
  const reportSample = useEffectEvent(onSample);

  useEffect(() => {
    const element = videoRef.current;
    if (!element) return;
    const video = element;

    let detector: PoseLandmarker | undefined;
    let disposed = false;
    let animation = 0;
    const observesVideoFrames = typeof video.requestVideoFrameCallback === "function";
    let frameCallback: number | undefined;
    let deliveredFrames = 0;
    let lastVideoFrame = observesVideoFrames ? 0 : -1;
    let hasLiveSample = false;
    let lastSampleAt = -Infinity;
    let lastInferenceAt = -Infinity;
    let faceDetector: FaceLandmarker | undefined;
    let faceContext: CanvasRenderingContext2D | null = null;
    let lastFaceAt = -Infinity;
    let faceTracking: FaceTrackingState | undefined;

    function closeFace() {
      faceDetector?.close();
      faceDetector = undefined;
      faceContext = null;
      faceTracking = undefined;
    }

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
        stopSampling();
        detector.close();
        detector = undefined;
        closeFace();
        setResult({ phase: "error" });
        reportSample(null);
      }
    }

    analyze.current = frame => {
      if (disposed || document.hidden) return;
      return detect(frame, frame.width, frame.height, performance.now());
    };

    function sampleFace(source: HTMLVideoElement, pose: PoseData | undefined, now: number) {
      if (!faceDetector || !faceContext) return;
      const subject = pose && faceSubject(pose);
      if (!subject) {
        faceTracking = undefined;
        return;
      }
      if (faceTracking && !sameFaceSubject(faceTracking.sample.subject, subject)) faceTracking = undefined;
      if (faceSampleDue(lastFaceAt, now)) {
        lastFaceAt = now;
        try {
          const direction = detectFaceDirection(faceDetector, faceContext, source, subject, now);
          faceTracking = direction
            ? observeFaceDirection(faceTracking, { subject, direction, sampledAt: now })
            : undefined;
        } catch {
          closeFace();
        }
      }
      return currentFaceDirection(faceTracking, subject, now);
    }

    function tick(now: number) {
      if (disposed || document.hidden || !detector) return;
      const frame = observesVideoFrames ? deliveredFrames : video.currentTime;
      const action = liveFrameAction(video, frame !== lastVideoFrame, now - lastSampleAt, hasLiveSample);
      if (action === "sample") {
        lastSampleAt = now;
        lastVideoFrame = frame;
        const pose = detect(video, video.videoWidth, video.videoHeight, now);
        if (!detector) return;
        hasLiveSample = true;
        setResult({ phase: "tracking", pose });
        reportSample({ pose, face: sampleFace(video, pose, now), sampledAt: now });
      } else if (action === "expire") {
        clearPose();
      }
      animation = requestAnimationFrame(tick);
    }

    function watchVideoFrames() {
      frameCallback = video.requestVideoFrameCallback(() => {
        if (disposed || document.hidden) return;
        deliveredFrames++;
        watchVideoFrames();
      });
    }

    function startSampling() {
      if (observesVideoFrames) watchVideoFrames();
      animation = requestAnimationFrame(tick);
    }

    function stopSampling() {
      cancelAnimationFrame(animation);
      if (frameCallback !== undefined) {
        video.cancelVideoFrameCallback(frameCallback);
        frameCallback = undefined;
      }
    }

    function onVisibilityChange() {
      stopSampling();
      if (!detector) return;
      if (document.hidden) {
        clearPose();
      } else {
        startSampling();
      }
    }

    function clearPose() {
      hasLiveSample = false;
      lastVideoFrame = observesVideoFrames ? deliveredFrames : video.currentTime;
      faceTracking = undefined;
      if (detector) setResult({ phase: "waiting-frame" });
      reportSample(null);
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
      if (!document.hidden) startSampling();
      if (!analyzeFace) return;
      // Keep optional face model errors independent from the pose detector.
      void Promise.resolve().then(async () => {
        const context = createFaceContext();
        if (!context || disposed || !detector) return;
        const openedFace = await createFaceLandmarker("VIDEO");
        if (disposed || !detector) {
          openedFace.close();
          return;
        }
        faceContext = context;
        faceDetector = openedFace;
      }).catch(() => {});
    }).catch(() => {
      if (!disposed) setResult({ phase: "error" });
    });
    return () => {
      disposed = true;
      analyze.current = null;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      video.removeEventListener("pause", clearPose);
      video.removeEventListener("ended", clearPose);
      stopSampling();
      detector?.close();
      closeFace();
    };
  }, [videoRef, analyzeFace]);

  return { result, analyze };
}
