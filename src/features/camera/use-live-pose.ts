"use client";

import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import type { FaceLandmarker, PoseLandmarker } from "@mediapipe/tasks-vision";
import type { PoseData } from "../../types/pose";
import type { FrameAnalysis } from "../../types/reference";
import { createPoseLandmarker } from "../../lib/mediapipe/pose-landmarker";
import { createFaceContext, createFaceLandmarker, detectFaceForFrame, getImageFaceLandmarker } from "../../lib/mediapipe/face-landmarker";
import { faceBodyAssociation } from "../orientation/face-analysis";
import { adaptiveCapturePolicy } from "../guidance/adaptive-match";
import { liveFrameAction } from "./live-frame-policy";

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
    let animation = 0;
    let frameCallback: number | undefined;
    const observesFrames = typeof video.requestVideoFrameCallback === "function";
    let delivered = 0;
    let lastVideoFrame = -1;
    let lastSampleAt = -Infinity;
    let poseTimestamp = -Infinity;
    let faceTimestamp = -Infinity;
    let hasLiveSample = false;
    let bodyCheck: { pose?: PoseData; count: number; at: number } | undefined;
    let faceCheck: { result: ReturnType<typeof detectFaceForFrame>; at: number } | undefined;

    function readFrame(source: HTMLVideoElement | HTMLCanvasElement, frame: PoseData["frame"], now: number, final: boolean) {
      if (!poseModel) return {};
      if (final || analyzeBody || !bodyCheck || now - bodyCheck.at >= adaptiveCapturePolicy.subjectCheckIntervalMs) {
        poseTimestamp = Math.max(now, poseTimestamp + 1);
        const result = poseModel.detectForVideo(source, poseTimestamp);
        const count = result.landmarks.length;
        bodyCheck = {
          count, at: now,
          pose: count === 1 ? { frame, landmarks: result.landmarks[0], worldLandmarks: result.worldLandmarks[0] } : undefined,
        };
      }
      // Do not combine observations across stream geometry changes.
      if (bodyCheck.pose && (bodyCheck.pose.frame.width !== frame.width || bodyCheck.pose.frame.height !== frame.height)) return {};
      if (bodyCheck.count > 1) {
        faceCheck = undefined;
        return { multipleSubjects: true };
      }

      const pose = bodyCheck.pose;
      if (faceModel && (final || !faceCheck || now - faceCheck.at >= adaptiveCapturePolicy.faceIntervalMs)) {
        const faceStartedAt = performance.now();
        faceTimestamp = Math.max(faceStartedAt, faceTimestamp + 1);
        try {
          faceCheck = {
            at: faceStartedAt,
            result: detectFaceForFrame(faceModel, source, frame, analyzeBody ? pose : undefined, faceTimestamp, imageFaceModel, cropContext),
          };
        } catch {
          faceCheck = undefined;
          faceModel.close();
          faceModel = undefined;
          if (!analyzeBody) throw new Error("Face inference failed");
        }
      }
      const evaluatedAt = performance.now();
      const fresh = evaluatedAt - bodyCheck.at < adaptiveCapturePolicy.maxSampleGapMs;
      if (!fresh) return {};
      const observation = faceCheck && evaluatedAt - faceCheck.at < adaptiveCapturePolicy.faceMaxAgeMs ? faceCheck : undefined;
      if (observation && observation.result.count > 1) return { multipleSubjects: true };
      const face = observation?.result.sample;
      const association = face ? faceBodyAssociation(face, pose) : "unconfirmed";
      if (association === "different") return { multipleSubjects: true };
      return {
        pose: analyzeBody ? pose : undefined,
        face: analyzeBody && association !== "matched" ? undefined : face,
        faceSampledAt: observation?.at,
      };
    }

    function fail() {
      stopSampling();
      poseModel?.close();
      poseModel = undefined;
      faceModel?.close();
      faceModel = undefined;
      setResult({ phase: "error" });
      reportSample(null);
    }

    analyze.current = frame => {
      if (disposed || document.hidden || !poseModel) return;
      try {
        return readFrame(frame, { width: frame.width, height: frame.height }, performance.now(), true);
      } catch {
        fail();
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
      if (paused || document.hidden || !poseModel || (!analyzeBody && !faceModel)) return;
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
      if (document.hidden) clearAnalysis();
      else startSampling();
    }

    function onPageHide() {
      stopSampling();
      clearAnalysis();
    }

    window.addEventListener("pagehide", onPageHide);
    document.addEventListener("visibilitychange", onVisibilityChange);
    video.addEventListener("pause", clearAnalysis);
    video.addEventListener("ended", clearAnalysis);
    void createPoseLandmarker("VIDEO", analyzeFace ? 2 : 1).then(opened => {
      if (disposed) return opened.close();
      poseModel = opened;
      if (analyzeBody) startSampling();
      if (!analyzeFace) return;
      if (analyzeBody) {
        cropContext = createFaceContext();
        void getImageFaceLandmarker().then(openedImage => { if (!disposed) imageFaceModel = openedImage; }).catch(() => {});
      }
      return createFaceLandmarker("VIDEO").then(openedFace => {
        if (disposed || !poseModel) return openedFace.close();
        faceModel = openedFace;
        if (!analyzeBody) startSampling();
      }).catch(() => {
        if (!disposed && !analyzeBody) setResult({ phase: "error" });
      });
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
      poseModel?.close();
      faceModel?.close();
    };
  }, [videoRef, analyzeBody, analyzeFace, paused]);

  return { result, analyze };
}
