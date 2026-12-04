"use client";

import { useEffect, useImperativeHandle, useState, type RefObject } from "react";
import type { ReferenceSelection } from "../../../types/reference";
import type { MatchStatus } from "../../../types/matching";
import type { PoseData } from "../../../types/pose";
import { guideFrame, poseInOutputFrame } from "../../composition/composition-matcher";
import { evaluateLiveMatch } from "../../guidance/live-match";
import { captureVoiceCue } from "../../guidance/capture-feedback";
import { buildGuidanceCandidates } from "../../guidance/guidance-engine";
import { usableLandmark } from "../../matching/match-policy";
import { poseAngles, poseSegments } from "../../pose/pose-matcher";
import { faceSubject } from "../../orientation/face-direction";
import { compareOrientation, headPitchCorrection } from "../../orientation/orientation-analyzer";
import { useLivePose } from "../use-live-pose";
import { useAutoShoot } from "../use-auto-shoot";
import { useGuidanceCue } from "../use-guidance-cue";
import type { VoiceCue } from "../../guidance/voice-controller";

const connections = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
];
const cueJoints: Readonly<Record<string, readonly number[]>> = {
  "joint:leftElbow": [11, 13, 15], "joint:rightElbow": [12, 14, 16],
  "joint:leftHip": [11, 23, 25], "joint:rightHip": [12, 24, 26],
  "joint:leftKnee": [23, 25, 27], "joint:rightKnee": [24, 26, 28],
  "segment:leftUpperArm": [11, 13], "segment:rightUpperArm": [12, 14],
  "segment:leftForearm": [13, 15], "segment:rightForearm": [14, 16],
  "segment:leftThigh": [23, 25], "segment:rightThigh": [24, 26],
  "segment:leftLowerLeg": [25, 27], "segment:rightLowerLeg": [26, 28],
};
const joints = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28];
const labels: Record<MatchStatus, string> = {
  matched: "일치", "not-matched": "보정 필요", unavailable: "분석 불가",
};

interface GuideProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  selection: ReferenceSelection;
  mirror: boolean;
  analysisRef: RefObject<((frame: HTMLCanvasElement) => PoseData | undefined) | null>;
  autoEnabled: boolean;
  paused: boolean;
  voiceEnabled: boolean;
  capturing: boolean;
  autoRejected: boolean;
  updateVoice: (cue?: VoiceCue) => void;
  stopVoice: () => void;
  onAutoCapture: (pose: PoseData) => void;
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
  videoRef, selection, mirror, analysisRef, autoEnabled, paused, voiceEnabled, capturing, autoRejected, updateVoice, stopVoice, onAutoCapture, onRetry,
}: GuideProps & { onRetry: () => void }) {
  const { mode, reference } = selection;
  const compositionMode = mode === "full-composition";
  const { countdown, feedback, observe } = useAutoShoot(autoEnabled && !paused, onAutoCapture, reference.scope?.joints);
  const guidance = useGuidanceCue(countdown !== null || paused || capturing, mirror);
  const { result: live, analyze } = useLivePose(videoRef, !!reference.faceDirection, sample => {
    if (!sample) {
      guidance.reset();
      observe(undefined, performance.now());
      return;
    }
    const { pose, face, sampledAt } = sample;
    const match = evaluateLiveMatch(reference, pose, mode);
    observe(match.autoShootMatch ? pose : undefined, sampledAt);
    if (paused || capturing || countdown !== null) return;
    const visiblePose = poseInOutputFrame(pose);
    const currentFace = visiblePose && faceSubject(visiblePose) ? face : undefined;
    guidance.sample(buildGuidanceCandidates({
      pose, match, mode, mirror, requireFraming: compositionMode || autoEnabled,
      orientation: {
        ...compareOrientation(reference.pose, visiblePose, { reference: reference.faceDirection, current: currentFace }),
        headCorrection: headPitchCorrection(reference.faceDirection, currentFace),
      },
    }), sampledAt);
  });
  useImperativeHandle(analysisRef, () => frame => analyze.current?.(frame), [analyze]);
  const current = live.phase === "tracking" ? live.pose : undefined;
  const match = evaluateLiveMatch(reference, current, mode);
  const eligibleMatch = autoEnabled ? match.autoShootMatch : match.status === "matched";
  const statusCue = captureVoiceCue(autoEnabled, eligibleMatch, feedback, autoRejected);
  const correction = guidance.voiceCue;
  const speechCue = statusCue?.interrupt ? statusCue : correction
    ? { key: correction.key, text: correction.text, interrupt: correction.priority === "blocking", repeat: correction.priority !== "blocking" }
    : statusCue;
  useEffect(() => stopVoice, [stopVoice, mirror]);
  const { key, text, interrupt, repeat } = speechCue ?? {};
  useEffect(() => {
    if (paused || capturing) stopVoice();
    else if (voiceEnabled) updateVoice(key && text ? { key, text, interrupt, repeat } : undefined);
  }, [voiceEnabled, paused, capturing, key, text, interrupt, repeat, updateVoice, stopVoice]);
  if (paused) return null;
  const { width, height } = guideFrame;
  const { points, targetBounds } = match;
  const scope = reference.scope;
  const visibleConnections = scope && scope.kind !== "full" ? [
    ...poseSegments.filter(([key]) => scope.segments.includes(key)).map(([, a, b]) => [a, b]),
    ...poseAngles.filter(([key]) => scope.angles.includes(key)).flatMap(([, a, b, c]) => [[a, b], [b, c]]),
  ] : connections;
  const highlighted = guidance.cue?.part ? cueJoints[guidance.cue.part] : undefined;
  const color = highlighted || match.pose === "matched" ? "#6ee7a5" : "#facc62";

  return (
    <>
      <svg
        aria-hidden="true"
        data-testid="target-skeleton"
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
        <g stroke={color} fill={color} strokeWidth="3" strokeLinecap="round">
          {visibleConnections.filter(([from, to], index) => visibleConnections.findIndex(([a, b]) => a === from && b === to) === index).map(([from, to]) => {
            if (reference.scope && (!reference.scope.joints.includes(from) || !reference.scope.joints.includes(to))) return null;
            const a = points[from];
            const b = points[to];
            if (!usableLandmark(a, 0.25) || !usableLandmark(b, 0.25)) return null;
            const warning = highlighted?.includes(from) && highlighted.includes(to);
            return <line key={`${from}-${to}`} x1={a.x * width} y1={a.y * height} x2={b.x * width} y2={b.y * height} stroke={warning ? "#facc62" : undefined} />;
          })}
          {joints.map(index => {
            if (reference.scope && !reference.scope.joints.includes(index)) return null;
            const point = points[index];
            if (!usableLandmark(point, 0.25)) return null;
            const warning = highlighted?.includes(index) ? "#facc62" : undefined;
            return <circle key={index} cx={point.x * width} cy={point.y * height} r="2.5" fill={warning} stroke={warning} />;
          })}
        </g>
      </svg>
      {countdown !== null && (
        <div
          role="status"
          style={{ position: "absolute", inset: "0", display: "grid", placeItems: "center", pointerEvents: "none" }}
        >
          <span style={{ borderRadius: "2rem", background: "rgba(0,0,0,.8)", color: "white", padding: "0.75rem 1.25rem", fontSize: "1.25rem", fontWeight: 600 }}>
            자동 촬영 {countdown}초
          </span>
        </div>
      )}
      {live.phase === "tracking" && guidance.cue && (
        <div className="pointer-events-none absolute inset-x-3 top-4 flex justify-center">
          <p data-testid="guidance-cue" className="max-w-full rounded-3xl bg-black/75 px-4 py-2 text-center text-sm font-semibold text-white">
            {guidance.cue.text}
          </p>
        </div>
      )}
      <div className="absolute inset-x-3 bottom-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center text-xs text-white">
        <div className="flex flex-wrap justify-center gap-x-3 gap-y-1 rounded-3xl bg-black/75 px-3 py-2">
          {live.phase === "loading" && <span role="status">포즈 분석을 준비하고 있습니다.</span>}
          {live.phase === "waiting-frame" && <span role="status">새 카메라 영상을 기다리고 있습니다.</span>}
          {live.phase === "error" && (
            <>
              <span role="alert">실시간 포즈 분석을 시작하지 못했습니다.</span>
              <button type="button" onClick={onRetry} className="min-h-11 px-2 underline">분석 다시 시도</button>
            </>
          )}
          {live.phase === "tracking" && (
            <>
              <span>자세 · {labels[match.pose]}</span>
              {compositionMode && <span>구도 · {labels[match.composition]}</span>}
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
