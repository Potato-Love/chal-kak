"use client";

import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import type { FaceLandmarker, PoseLandmarker } from "@mediapipe/tasks-vision";
import type { PoseData } from "../../types/pose";
import type { FrameAnalysis } from "../../types/reference";
import { createPoseLandmarker } from "../../lib/mediapipe/pose-landmarker";
import { createFaceContext, createFaceLandmarker, detectFaceForFrame, FaceCropInferenceError, getImageFaceLandmarker, releaseFailedImageFaceLandmarker } from "../../lib/mediapipe/face-landmarker";
import { faceBodyAssociation } from "../orientation/face-analysis";
import { adaptiveCapturePolicy } from "../guidance/adaptive-match";
import { createFaceModelRecovery } from "./face-model-recovery";
import { frameSubjectStatus, liveFrameAction } from "./live-frame-policy";

type LiveAnalysis =
  | { phase: "loading" | "error" | "waiting-frame" }
  | { phase: "tracking"; analysis: FrameAnalysis };

export function useLivePose(
  videoRef: RefObject<HTMLVideoElement | null>,
  analyzeBody: boolean,
  analyzeFace: boolean,
  paused: boolean,
  onSample: (sample: { analysis: FrameAnalysis; sampledAt: number } | null) => void,
) {
  const [result, setResult] = useState<LiveAnalysis>({ phase: "loading" });
  const [faceFailed, setFaceFailed] = useState(false);
  const analyze = useRef<(frame: HTMLCanvasElement) => FrameAnalysis | undefined>(null);
  const reportSample = useEffectEvent(onSample);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    let poseModel: PoseLandmarker | undefined;
    let faceModel: FaceLandmarker | undefined;
    let imageFaceModel: FaceLandmarker | undefined;
    let cropContext: CanvasRenderingContext2D | null = null;
    let disposed = false;
    let faceRetry: ReturnType<typeof setTimeout> | undefined;
    let waitingToOpenFace = false;
    const recovery = createFaceModelRecovery();
    let animation = 0;
    let frameCallback: number | undefined;
    const observesFrames = typeof video.requestVideoFrameCallback === "function";
    let delivered = 0;
    let lastVideoFrame = -1;
    let lastSampleAt = -Infinity;
    let poseTimestamp = -Infinity;
    let faceTimestamp = -Infinity;
    let hasLiveSample = false;
    let bodyCheck: { pose?: PoseData; count: number; sourceAt: number; startedAt: number } | undefined;
    let faceCheck: { result: ReturnType<typeof detectFaceForFrame>; startedAt: number; sourceAt: number } | undefined;
    let geometry: PoseData["frame"] | undefined;

    function closeFace() {
      faceCheck = undefined;
      faceModel?.close();
      faceModel = undefined;
    }

    function retryFace() {
      closeFace();
      const delay = recovery.retryDelay();
      if (delay === undefined) setFaceFailed(true);
      else {
        waitingToOpenFace = true;
        if (!document.hidden && !paused) faceRetry = setTimeout(openFace, delay);
      }
    }

    function openFace() {
      faceRetry = undefined;
      if (disposed || !poseModel || paused || document.hidden) {
        waitingToOpenFace = !!poseModel;
        return;
      }
      waitingToOpenFace = false;
      if (analyzeBody && !imageFaceModel) {
        void getImageFaceLandmarker().then(opened => {
          if (!disposed && poseModel) imageFaceModel = opened;
        }).catch(() => {});
      }
      void createFaceLandmarker("VIDEO").then(opened => {
        if (disposed || !poseModel) opened.close();
        else faceModel = opened;
      }).catch(() => {
        if (!disposed && poseModel) retryFace();
      });
    }

    function readFrame(source: HTMLVideoElement | HTMLCanvasElement, frame: PoseData["frame"], now: number, final: boolean) {
      if (!poseModel) return {};
      if (geometry && (geometry.width !== frame.width || geometry.height !== frame.height)) {
        clearAnalysis();
      }
      geometry = frame;
      if (final || analyzeBody || !bodyCheck || now - bodyCheck.sourceAt >= adaptiveCapturePolicy.subjectCheckIntervalMs) {
        const startedAt = performance.now();
        poseTimestamp = Math.max(startedAt, poseTimestamp + 1);
        const result = poseModel.detectForVideo(source, poseTimestamp);
        const count = result.landmarks.length;
        bodyCheck = {
          count, sourceAt: now, startedAt,
          pose: count === 1 ? { frame, landmarks: result.landmarks[0], worldLandmarks: result.worldLandmarks[0] } : undefined,
        };
      }
      if (bodyCheck.count > 1) {
        faceCheck = undefined;
        return { multipleSubjects: true, poseSampledAt: bodyCheck.startedAt };
      }

      const pose = bodyCheck.pose;
      if (faceModel && (final || !faceCheck || now - faceCheck.sourceAt >= adaptiveCapturePolicy.faceIntervalMs ||
        (bodyCheck.sourceAt === now && !analyzeBody))) {
        const faceStartedAt = performance.now();
        faceTimestamp = Math.max(faceStartedAt, faceTimestamp + 1);
        try {
          faceCheck = {
            startedAt: faceStartedAt, sourceAt: now,
            result: detectFaceForFrame(faceModel, source, frame, analyzeBody ? pose : undefined, faceTimestamp, imageFaceModel, cropContext),
          };
          recovery.inferred();
        } catch (error) {
          if (error instanceof FaceCropInferenceError && imageFaceModel) {
            releaseFailedImageFaceLandmarker(imageFaceModel);
            imageFaceModel = undefined;
          }
          retryFace();
        }
      }
      const face = faceCheck?.result.sample;
      const status = frameSubjectStatus({
        pose: bodyCheck,
        face: faceCheck && { sourceAt: faceCheck.sourceAt, startedAt: faceCheck.startedAt, count: faceCheck.result.count },
        evaluatedAt: performance.now(),
        maxPoseAge: adaptiveCapturePolicy.maxSampleGapMs,
        maxFaceAge: adaptiveCapturePolicy.faceMaxAgeMs,
        requireBody: analyzeBody,
        association: face ? faceBodyAssociation(face, pose) : "unconfirmed",
      });
      if (status === "expired") return {};
      if (status === "multiple") return { multipleSubjects: true };
      return {
        pose: analyzeBody ? pose : undefined,
        poseSampledAt: bodyCheck.startedAt,
        face: status === "paired" ? face : undefined,
        faceSampledAt: status === "paired" && face ? faceCheck?.startedAt : undefined,
      };
    }

    function fail() {
      stopSampling();
      poseModel?.close();
      poseModel = undefined;
      clearTimeout(faceRetry);
      closeFace();
      setResult({ phase: "error" });
      reportSample(null);
    }

    analyze.current = frame => {
      if (disposed || document.hidden || !poseModel) return;
      try {
        return readFrame(frame, { width: frame.width, height: frame.height }, performance.now(), true);
      } catch {
        fail();
      } finally {
        // Frozen-frame inference must never be reused as a live observation.
        bodyCheck = undefined;
        faceCheck = undefined;
      }
    };

    function tick(now: number) {
      if (disposed || paused || document.hidden || !poseModel) return;
      const frame = observesFrames ? delivered : video!.currentTime;
      const action = liveFrameAction(video!, frame !== lastVideoFrame, now - lastSampleAt, hasLiveSample);
      if (action === "sample") {
        lastSampleAt = now;
        lastVideoFrame = frame;
        try {
          const analysis = readFrame(video!, { width: video!.videoWidth, height: video!.videoHeight }, now, false);
          hasLiveSample = true;
          setResult({ phase: "tracking", analysis });
          reportSample({ analysis, sampledAt: now });
        } catch {
          fail();
          return;
        }
      } else if (action === "expire") {
        clearAnalysis();
      }
      animation = requestAnimationFrame(tick);
    }

    function watchVideoFrames() {
      frameCallback = video!.requestVideoFrameCallback(() => {
        if (disposed || document.hidden) return;
        delivered++;
        watchVideoFrames();
      });
    }

    function startSampling() {
      if (paused || document.hidden || !poseModel) return;
      if (observesFrames) watchVideoFrames();
      animation = requestAnimationFrame(tick);
    }

    function stopSampling() {
      cancelAnimationFrame(animation);
      if (frameCallback !== undefined) {
        video!.cancelVideoFrameCallback(frameCallback);
        frameCallback = undefined;
      }
    }

    function clearAnalysis() {
      hasLiveSample = false;
      lastVideoFrame = observesFrames ? delivered : video!.currentTime;
      bodyCheck = undefined;
      faceCheck = undefined;
      if (poseModel) setResult({ phase: "waiting-frame" });
      reportSample(null);
    }

    function onVisibilityChange() {
      stopSampling();
      if (document.hidden) {
        clearTimeout(faceRetry);
        clearAnalysis();
      } else {
        if (waitingToOpenFace) openFace();
        startSampling();
      }
    }

    function onPageHide() {
      clearTimeout(faceRetry);
      stopSampling();
      clearAnalysis();
    }

    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibilityChange);
    video.addEventListener("pause", clearAnalysis);
    video.addEventListener("ended", clearAnalysis);
    void createPoseLandmarker("VIDEO", 2).then(opened => {
      if (disposed) return opened.close();
      poseModel = opened;
      setFaceFailed(false);
      startSampling();
      if (!analyzeFace) return;
      if (analyzeBody) cropContext = createFaceContext();
      openFace();
    }).catch(() => {
      if (!disposed) setResult({ phase: "error" });
    });
    return () => {
      disposed = true;
      analyze.current = null;
      window.removeEventListener("pagehide", onPageHide);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      video.removeEventListener("pause", clearAnalysis);
      video.removeEventListener("ended", clearAnalysis);
      stopSampling();
      clearTimeout(faceRetry);
      poseModel?.close();
      closeFace();
    };
  }, [videoRef, analyzeBody, analyzeFace, paused]);

  return { result, analyze, faceFailed };
}
