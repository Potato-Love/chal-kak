"use client";

import { useImperativeHandle, useState, type RefObject } from "react";
import type { ReferenceSelection } from "../../../types/reference";
import type { MatchStatus } from "../../../types/matching";
import type { PoseData } from "../../../types/pose";
import { guideFrame } from "../../composition/composition-matcher";
import { evaluateLiveMatch } from "../../guidance/live-match";
import { buildGuidanceCandidates } from "../../guidance/guidance-engine";
import { usableLandmark } from "../../matching/match-policy";
import { compareOrientation } from "../../orientation/orientation-analyzer";
import { useLivePose } from "../use-live-pose";
import { useAutoShoot } from "../use-auto-shoot";
import { useGuidanceCue } from "../use-guidance-cue";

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
  analysisRef: RefObject<((frame: HTMLCanvasElement) => PoseData | undefined) | null>;
  autoEnabled: boolean;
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
  videoRef, selection, mirror, analysisRef, autoEnabled, onAutoCapture, onRetry,
}: GuideProps & { onRetry: () => void }) {
  const { mode, reference } = selection;
  const compositionMode = mode === "full-composition";
  const { countdown, observe } = useAutoShoot(autoEnabled, onAutoCapture);
  const guidance = useGuidanceCue(countdown !== null, mirror);
  const { result: live, analyze } = useLivePose(videoRef, !!reference.faceDirection, sample => {
    if (!sample) {
      guidance.reset();
      observe(undefined, performance.now());
      return;
    }
    const { pose, face, sampledAt } = sample;
    const match = evaluateLiveMatch(reference, pose, mode);
    observe(match.autoShootMatch ? pose : undefined, sampledAt);
    if (countdown !== null) return;
    guidance.sample(buildGuidanceCandidates({
      pose, match, mode, mirror, requireFraming: compositionMode || autoEnabled,
      orientation: compareOrientation(reference.pose, pose, { reference: reference.faceDirection, current: face }),
    }), sampledAt);
  });
  useImperativeHandle(analysisRef, () => frame => analyze.current?.(frame), [analyze]);
  const current = live.phase === "tracking" ? live.pose : undefined;
  const match = evaluateLiveMatch(reference, current, mode);
  const { width, height } = guideFrame;
  const { points, targetBounds } = match;
  const color = match.status === "matched" ? "#4ade80" : "#fbbf24";

  return (
    <>
      <svg
        aria-hidden="true"
        data-testid="target-skeleton"
        viewBox={`0 0 ${width} ${height}`}
        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", transform: mirror ? "scaleX(-1)" : undefined }}
      >
        {compositionMode && targetBounds && (
          <rect
            data-testid="composition-frame"
            x={targetBounds.bounds.left * width}
            y={targetBounds.bounds.top * height}
            width={targetBounds.width * width}
            height={targetBounds.height * height}
            fill="none"
            stroke={match.composition === "matched" ? "#4ade80" : "#38bdf8"}
            strokeWidth="2"
            strokeDasharray="6 4"
          />
        )}
        <g stroke={color} fill={color} strokeWidth="3" strokeLinecap="round">
          {connections.map(([from, to]) => {
            const a = points[from];
            const b = points[to];
            if (!usableLandmark(a, 0.25) || !usableLandmark(b, 0.25)) return null;
            return <line key={`${from}-${to}`} x1={a.x * width} y1={a.y * height} x2={b.x * width} y2={b.y * height} />;
          })}
          {joints.map(index => {
            const point = points[index];
            if (!usableLandmark(point, 0.25)) return null;
            return <circle key={index} cx={point.x * width} cy={point.y * height} r="2.5" />;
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
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-sm" style={{ position: "absolute", inset: "auto 0 0", background: "rgba(0,0,0,.72)", color: "white" }}>
        {live.phase === "loading" && <span role="status">포즈 분석을 준비하고 있습니다.</span>}
        {live.phase === "waiting-frame" && <span role="status">새 카메라 영상을 기다리고 있습니다.</span>}
        {live.phase === "error" && (
          <>
            <span role="alert">실시간 포즈 분석을 시작하지 못했습니다.</span>
            <button type="button" onClick={onRetry} className="underline">분석 다시 시도</button>
          </>
        )}
        {live.phase === "tracking" && (
          <>
            <span>자세 · {labels[match.pose]}</span>
            {compositionMode && <span>구도 · {labels[match.composition]}</span>}
            {guidance.cue && <span data-testid="guidance-cue" className="basis-full">{guidance.cue.text}</span>}
          </>
        )}
      </div>
    </>
  );
}
