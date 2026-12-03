import type { CaptureMode } from "../../types/capture";
import type { DirectionAssessment } from "../../types/capture-diagnostics";
import type { PoseData } from "../../types/pose";
import { jointAngleTolerance, matchPolicy } from "../matching/match-policy";
import { posePartLabels } from "../pose/pose-part-labels";
import { getAnalysisFeedback } from "./analysis-feedback";
import type { evaluateLiveMatch } from "./live-match";

type LiveMatch = ReturnType<typeof evaluateLiveMatch>;

export interface GuidanceAction {
  readonly key: string;
  readonly actor: "subject" | "photographer" | "system";
  readonly priority: "blocking" | "composition" | "pose" | "direction";
  readonly text: string;
}

function compositionCues(match: LiveMatch, mirror: boolean): GuidanceAction[] {
  const { targetBounds: target, currentBounds: current } = match;
  if (match.composition !== "not-matched" || !current || !target) return [];
  const { compositionX: toleranceX, compositionY: toleranceY } = matchPolicy;
  const x = (target.centerX - current.centerX) / toleranceX;
  const y = (target.centerY - current.centerY) / toleranceY;
  const width = (target.width - current.width) / (2 * toleranceX);
  const height = (target.height - current.height) / (2 * toleranceY);

  const limbSize = match.compositionAssessment.status === "available"
    ? match.compositionAssessment.result.limbSizeDelta : undefined;
  const resize = limbSize === undefined
    ? (Math.abs(width) >= Math.abs(height) ? width : height) : limbSize / toleranceY;
  const cue = { actor: "photographer", priority: "composition" } as const;
  const shift = (direction: string, ratio: number) => ({
    ratio: Math.abs(ratio),
    action: { ...cue, key: `composition:${direction}`, text: `화면에서 인물이 ${direction}에 오도록 위치를 조정해 주세요.` },
  });
  const candidates = [
    shift((mirror ? -x : x) > 0 ? "오른쪽" : "왼쪽", x),
    shift(y > 0 ? "아래쪽" : "위쪽", y),
    {
      ratio: Math.abs(resize),
      action: resize > 0
        ? { ...cue, key: "composition:larger", text: "화면에서 인물이 더 크게 보이도록 거리를 조정해 주세요." }
        : { ...cue, key: "composition:smaller", text: "화면에서 인물이 더 작게 보이도록 거리를 조정해 주세요." },
    },
  ].filter(candidate => candidate.ratio > 1).sort((a, b) => b.ratio - a.ratio);
  return candidates.length > 0
    ? candidates.map(({ action }) => action)
    : [{ ...cue, key: "composition:frame", text: "인물을 목표 프레임에 맞춰 주세요." }];
}

function poseCues(match: LiveMatch): GuidanceAction[] {
  const assessment = match.poseAssessment;
  if (assessment.status !== "available" || assessment.result.matched) return [];
  const { jointErrors, segmentErrors } = assessment.result;
  return [
    ...Object.entries(jointErrors).map(([part, error]) => ({
      part, ratio: error / jointAngleTolerance(part), adjustment: "각도를", key: `joint:${part}`,
    })),
    ...Object.entries(segmentErrors ?? {}).map(([part, error]) => ({
      part, ratio: error / matchPolicy.segmentDegrees, adjustment: "방향을", key: `segment:${part}`,
    })),
  ]
    .filter(({ part, ratio }) => !!posePartLabels[part] && Number.isFinite(ratio) && ratio > 1)
    .sort((a, b) => b.ratio - a.ratio || a.key.localeCompare(b.key))
    .map(({ part, adjustment, key }) => ({
      key, actor: "subject", priority: "pose",
      text: `${posePartLabels[part]} ${adjustment} 레퍼런스에 맞춰 보세요.`,
    }));
}

/** Ordered from the most urgent safe instruction to optional orientation feedback. */
export function buildGuidanceCandidates({
  pose, match, orientation, mode, mirror, requireFraming,
}: {
  pose?: PoseData;
  match: LiveMatch;
  orientation: DirectionAssessment;
  mode: CaptureMode;
  mirror: boolean;
  requireFraming: boolean;
}): GuidanceAction[] {
  const issue = getAnalysisFeedback(pose, match, requireFraming);
  if (issue) return [{ key: `analysis:${issue}`, actor: "system", priority: "blocking", text: issue }];

  const candidates = [
    ...(mode === "full-composition" ? compositionCues(match, mirror) : []),
    ...poseCues(match),
  ];
  if (orientation.torso === "not-matched") {
    candidates.push({ key: "direction:torso", actor: "subject", priority: "direction", text: "몸통 방향을 레퍼런스에 맞춰 보세요." });
  }
  if (orientation.head === "not-matched") {
    candidates.push({ key: "direction:head", actor: "subject", priority: "direction", text: "고개 방향을 레퍼런스에 맞춰 보세요." });
  }
  return candidates;
}
