"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type RefObject } from "react";
import type { FrameAnalysis, ReferenceSelection } from "../../../types/reference";
import type { MatchStatus } from "../../../types/matching";
import { guideFrame } from "../../composition/composition-matcher";
import {
  adaptiveAutoSample, autoFrameAlignment, buildAdaptiveGuidance, stampGuidanceObservations, evaluateAdaptiveMatch, faceComparisonSettings, observeEyeCue, stableAdaptiveFrame, sustainedEyeIssue,
} from "../../guidance/adaptive-match";
import { captureRejectionText, captureVoiceCue } from "../../guidance/capture-feedback";
import type { AutoStopReason } from "../../capture/auto-shoot";
import { usableLandmark } from "../../matching/match-policy";
import { poseAngles, poseSegments } from "../../pose/pose-matcher";
import { useLivePose } from "../use-live-pose";
import { useAutoShoot } from "../use-auto-shoot";
import { correctionGeometry } from "../correction-geometry";
import { ActiveCorrectionGuide } from "./active-correction-guide";
import { useGuidanceCue } from "../use-guidance-cue";
import type { VoiceCue } from "../../guidance/voice-controller";

const connections = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
];
const joints = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const labels: Record<MatchStatus, string> = {
  matched: "일치", "not-matched": "보정 필요", unavailable: "분석 불가",
};

interface GuideProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  selection: ReferenceSelection;
  mirror: boolean;
  analysisRef: RefObject<((frame: HTMLCanvasElement) => FrameAnalysis | undefined) | null>;
  autoEnabled: boolean;
  paused: boolean;
  voiceEnabled: boolean;
  capturing: boolean;
  autoRejected?: AutoStopReason;
  updateVoice: (cue?: VoiceCue) => void;
  stopVoice: () => void;
  onLiveAnalysis: (analysis?: FrameAnalysis, sampledAt?: number) => void;
  onAutoCapture: (sample: FrameAnalysis, anchor: FrameAnalysis) => void;
}

export function CameraGuide(props: GuideProps) {
  const [retry, setRetry] = useState(0);
  return (
    <CameraGuideAttempt
      key={retry}
      {...props}
      onRetry={() => setRetry(value => value + 1)}
    />
  );
}

function CameraGuideAttempt({
  videoRef, selection, mirror, analysisRef, autoEnabled, paused, voiceEnabled, capturing, autoRejected, updateVoice, stopVoice, onAutoCapture, onLiveAnalysis, onRetry,
}: GuideProps & { onRetry: () => void }) {
  const { mode, reference } = selection;
  const compositionMode = mode === "full-composition";
  const faceOnly = reference.kind === "face-only";
  const stable = useCallback((a: FrameAnalysis, b: FrameAnalysis, multiplier?: number) => stableAdaptiveFrame(selection, a, b, multiplier), [selection]);
  const { countdown, feedback, rejection, observe } = useAutoShoot(autoEnabled && !paused, onAutoCapture, stable);
  const guidance = useGuidanceCue(countdown !== null || paused || capturing, mirror,
    `${reference.id}:${selection.selectedAtMs}:${mode}:${selection.faceSettings?.direction}:${selection.faceSettings?.eyes}`);
  const [evaluation, setEvaluation] = useState<{
    frame: FrameAnalysis;
    match: ReturnType<typeof evaluateAdaptiveMatch>;
    eyeNeedsCorrection: boolean;
  }>();
  const eyeMismatch = useRef<ReturnType<typeof observeEyeCue>>(undefined);
  const lastAutoFace = useRef<number | undefined>(undefined);
  const faceSettings = faceComparisonSettings(selection);
  const wantsFace = faceSettings.direction || faceSettings.eyes;
  const { result: live, analyze, faceFailed } = useLivePose(videoRef, !faceOnly, wantsFace, paused, sample => {
    if (!sample) {
      onLiveAnalysis();
      eyeMismatch.current = undefined;
      setEvaluation(undefined);
      lastAutoFace.current = undefined;
      guidance.reset();
      observe(undefined, performance.now());
      return;
    }
    const { analysis, sampledAt } = sample;
    onLiveAnalysis(analysis, sampledAt);
    const match = evaluateAdaptiveMatch(selection, analysis);
    const faceTime = analysis.faceSampledAt;
    eyeMismatch.current = observeEyeCue(eyeMismatch.current, match, faceTime ?? sampledAt);
    const sustained = sustainedEyeIssue(eyeMismatch.current);
    setEvaluation({ frame: analysis, match, eyeNeedsCorrection: sustained });
    const alignment = sustained ? "eyes" : autoFrameAlignment(selection, match);
    if (alignment !== "matched" && alignment !== "near") {
      lastAutoFace.current = undefined;
      observe(undefined, sampledAt, alignment);
    } else if (adaptiveAutoSample(match, sustained, faceTime, lastAutoFace.current, alignment === "near") === "observe") {
      if (faceTime !== undefined) lastAutoFace.current = faceTime;
      observe(analysis, sampledAt, alignment);
    }
    if (paused || capturing || countdown !== null) return;
    const candidates = buildAdaptiveGuidance(selection, analysis, match, mirror, compositionMode || autoEnabled, sustained,
      autoEnabled && match.autoShootMatch && !sustained);
    const dimensions = videoRef.current && `${videoRef.current.videoWidth}:${videoRef.current.videoHeight}`;
    guidance.sample(stampGuidanceObservations(candidates, analysis, faceOnly, performance.now()),
      sampledAt, dimensions ?? "");
  });
  useImperativeHandle(analysisRef, () => frame => analyze.current?.(frame), [analyze]);
  const current = live.phase === "tracking" ? live.analysis : undefined;
  const evaluated = evaluation?.frame === current ? evaluation : undefined;
  const match = evaluated?.match ?? evaluateAdaptiveMatch(selection, current);
  const ready = !evaluated?.eyeNeedsCorrection && (!wantsFace || current?.faceSampledAt !== undefined);
  const eligibleMatch = ready && (autoEnabled ? match.autoShootMatch : match.status === "matched");
  const rejectionReason = autoRejected ?? rejection;
  // Keep the same one-shot announcement across a brief pause of this countdown.
  const voiceFeedback = feedback === "settling" && countdown !== null ? "countdown" : feedback;
  const statusCue = captureVoiceCue(autoEnabled, eligibleMatch, voiceFeedback, rejectionReason);
  const correction = !statusCue?.interrupt && live.phase === "tracking" && !capturing &&
    (!guidance.cue?.advisory || !autoEnabled || !eligibleMatch) ? guidance.cue : undefined;
  const speechCue = correction
    ? { key: correction.key, text: correction.text, interrupt: correction.priority === "blocking",
      repeat: correction.priority !== "blocking", cancelOnWithdrawal: true }
    : statusCue;
  useEffect(() => stopVoice, [stopVoice, mirror]);
  const { key, text, interrupt, repeat, cancelOnWithdrawal } = speechCue ?? {};
  useEffect(() => {
    if (paused || capturing) stopVoice();
    else if (voiceEnabled) updateVoice(key && text ? { key, text, interrupt, repeat, cancelOnWithdrawal } : undefined);
  }, [voiceEnabled, paused, capturing, key, text, interrupt, repeat, cancelOnWithdrawal, updateVoice, stopVoice]);
  if (paused) return null;
  const { width, height } = guideFrame;
  const { points, targetBounds } = match;
  const scope = reference.scope;
  const visibleConnections = scope && scope.kind !== "full" ? [
    ...poseSegments.filter(([key]) => scope.segments.includes(key)).map(([, a, b]) => [a, b]),
    ...poseAngles.filter(([key]) => scope.angles.includes(key)).flatMap(([, a, b, c]) => [[a, b], [b, c]]),
  ] : connections;
  const visual = correction?.visual;
  const geometry = visual && correctionGeometry(visual, match, mirror, match.axes);
  const faceGuideEyeLine = match.faceDirection === "matched" && !geometry?.facePlane ? match.currentFace?.eyeLine : undefined;
  const targetEyeLine = match.targetFace?.eyeLine;
  const color = match.pose === "matched" ? "#6ee7a5" : "#facc62";

  return (
    <>
      <svg
        aria-hidden="true"
        data-testid={faceOnly ? "target-face-guide" : "target-skeleton"}
        viewBox={`0 0 ${width} ${height}`}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", transform: mirror ? "scaleX(-1)" : undefined }}
      >
        {compositionMode && targetBounds && (
          <CompositionFrame
            left={targetBounds.bounds.left * width}
            top={targetBounds.bounds.top * height}
            width={targetBounds.width * width}
            height={targetBounds.height * height}
            matched={match.composition === "matched"}
          />
        )}
        {faceOnly && faceGuideEyeLine && targetEyeLine && (
          <g fill="none" stroke={match.faceDirection === "matched" ? "#6ee7a5" : "#facc62"} strokeWidth="2" strokeLinecap="round">
            <FaceAxes centerX={(faceGuideEyeLine[0].x + faceGuideEyeLine[1].x) * width / 2}
              centerY={(faceGuideEyeLine[0].y + faceGuideEyeLine[1].y) * height / 2}
              length={Math.max(12, Math.hypot((faceGuideEyeLine[1].x - faceGuideEyeLine[0].x) * width,
                (faceGuideEyeLine[1].y - faceGuideEyeLine[0].y) * height) / 2)}
              angle={Math.atan2((targetEyeLine[1].y - targetEyeLine[0].y) * height,
                (targetEyeLine[1].x - targetEyeLine[0].x) * width) * 180 / Math.PI} />
          </g>
        )}
        {!faceOnly && <g stroke={color} fill={color} strokeWidth="3" strokeLinecap="round">
          {visibleConnections.filter(([from, to], index) => visibleConnections.findIndex(([a, b]) => a === from && b === to) === index).map(([from, to]) => {
            if (reference.scope && (!reference.scope.joints.includes(from) || !reference.scope.joints.includes(to))) return null;
            const a = points[from];
            const b = points[to];
            if (!usableLandmark(a, 0.25) || !usableLandmark(b, 0.25)) return null;
            return <line key={`${from}-${to}`} x1={a.x * width} y1={a.y * height} x2={b.x * width} y2={b.y * height} />;
          })}
          {joints.map(index => {
            if (reference.scope && !reference.scope.joints.includes(index)) return null;
            const point = points[index];
            if (!usableLandmark(point, 0.25)) return null;
            return <circle key={index} cx={point.x * width} cy={point.y * height} r="2.5" />;
          })}
        </g>}
      </svg>
      {visual && geometry && (
        <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" viewBox={`0 0 ${width} ${height}`}>
          <ActiveCorrectionGuide key={correction.key} visual={visual} geometry={geometry}
            advisory={!!correction.advisory} progress={guidance.normalizedError} />
        </svg>
      )}
      {countdown !== null && (
        <div
          role="status"
          style={{ position: "absolute", inset: "0", display: "grid", placeItems: "center", pointerEvents: "none" }}
        >
          <span style={{ borderRadius: "2rem", background: "rgba(0,0,0,.8)", color: "white", padding: "0.75rem 1.25rem", fontSize: "1.25rem", fontWeight: 600 }}>
            {feedback === "settling" ? "자세 확인 중" : `자동 촬영 ${countdown}초`}
          </span>
        </div>
      )}
      {correction && (
        <div className="pointer-events-none absolute inset-x-3 top-4 flex justify-center">
          <p data-testid="guidance-cue" data-cue-key={correction.key} data-correction-progress={guidance.status} className="max-w-full rounded-3xl bg-black/75 px-4 py-2 text-center text-sm font-semibold text-white">
            {correction.text}
            {guidance.status === "near" && <span className="block text-xs font-normal text-white/80">목표에 가까워요.</span>}
            {guidance.status === "improving" && <span className="block text-xs font-normal text-white/80">오차가 줄고 있어요.</span>}
          </p>
        </div>
      )}
      <div className="absolute inset-x-3 bottom-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center text-xs text-white">
        <div className="flex flex-wrap justify-center gap-x-3 gap-y-1 rounded-3xl bg-black/75 px-3 py-2">
          {live.phase === "loading" && <span role="status">촬영 분석을 준비하고 있습니다.</span>}
          {live.phase === "waiting-frame" && <span role="status">새 카메라 영상을 기다리고 있습니다.</span>}
          {live.phase === "error" && (
            <>
              <span role="alert">실시간 촬영 분석을 시작하지 못했습니다.</span>
              <button type="button" onClick={onRetry} className="min-h-11 px-2 underline">분석 다시 시도</button>
            </>
          )}
          {rejectionReason && <span role="status">{captureRejectionText[rejectionReason]}</span>}
          {faceFailed && live.phase !== "error" && (
            <>
              <span role="alert">얼굴 분석을 실행하지 못했습니다.</span>
              <button type="button" onClick={onRetry} className="min-h-11 px-2 underline">얼굴 분석 다시 시도</button>
            </>
          )}
          {live.phase === "tracking" && (
            <>
              {!faceOnly && <span>자세 · {labels[match.pose]}</span>}
              {match.faceDirection !== "excluded" && match.faceDirection !== "disabled" &&
                <span>얼굴 방향 · {labels[match.faceDirection]}</span>}
              {compositionMode && <span>{faceOnly ? "얼굴 구도" : "구도"} · {labels[match.composition]}</span>}
            </>
          )}
        </div>
      </div>
    </>
  );
}

function CompositionFrame({ left, top, width, height, matched }: {
  left: number;
  top: number;
  width: number;
  height: number;
  matched: boolean;
}) {
  // Give a straight limb a visible guide without changing the scored box.
  left -= Math.max(0, 12 - width) / 2;
  top -= Math.max(0, 12 - height) / 2;
  width = Math.max(12, width);
  height = Math.max(12, height);
  const right = left + width;
  const bottom = top + height;
  const corner = Math.min(width, height) * 0.16;
  return (
    <g data-testid="composition-frame" fill="none" stroke={matched ? "#86efac" : "#fff"}>
      <rect x={left} y={top} width={width} height={height} strokeOpacity="0.38" strokeWidth="1" />
      <path
        d={`M ${left} ${top + corner} V ${top} H ${left + corner}
            M ${right - corner} ${top} H ${right} V ${top + corner}
            M ${left} ${bottom - corner} V ${bottom} H ${left + corner}
            M ${right - corner} ${bottom} H ${right} V ${bottom - corner}`}
        strokeWidth="2.5"
      />
    </g>
  );
}
function FaceAxes({ centerX, centerY, length, angle }: {
  centerX: number;
  centerY: number;
  length: number;
  angle: number;
}) {
  return (
    <g transform={`translate(${centerX} ${centerY}) rotate(${angle})`}>
      <line x1={-length} x2={length} y1={0} y2={0} />
      <line x1={0} x2={0} y1={-length * 0.75} y2={length * 1.4} strokeDasharray="4 4" />
    </g>
  );
}
