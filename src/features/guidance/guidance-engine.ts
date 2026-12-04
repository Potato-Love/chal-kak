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
  readonly priority: "blocking" | "composition" | "pose" | "direction" | "feedback";
  readonly text: string;
  readonly oppositeKey?: string;
  readonly score?: number;
  readonly part?: string;
  readonly personMissing?: boolean;
}

const directions = { left: "왼쪽", right: "오른쪽", up: "위", down: "아래" } as const;
const opposites = { left: "right", right: "left", up: "down", down: "up" } as const;
type Direction = keyof typeof directions;

export function compositionCues(
  match: Pick<LiveMatch, "targetBounds" | "currentBounds" | "composition" | "compositionAssessment">,
  mirror: boolean,
  faceSizeDelta?: number | null,
): GuidanceAction[] {
  const { targetBounds: target, currentBounds: current } = match;
  if (match.composition !== "not-matched" || !current || !target) return [];
  const { compositionX: toleranceX, compositionY: toleranceY } = matchPolicy;
  const x = (target.centerX - current.centerX) / toleranceX * (mirror ? -1 : 1);
  const y = (target.centerY - current.centerY) / toleranceY;
  const width = (target.width - current.width) / (2 * toleranceX);
  const height = (target.height - current.height) / (2 * toleranceY);
  const limbSize = match.compositionAssessment.status === "available"
    ? match.compositionAssessment.result.limbSizeDelta : undefined;
  // A depth change should change the visible width and height in the same direction.
  const corroboratedSize = Math.sign(width) === Math.sign(height) &&
    Math.min(Math.abs(width), Math.abs(height)) >= 0.35;
  const resize = faceSizeDelta !== undefined
    ? faceSizeDelta === null ? 0 : (Math.abs(width) >= Math.abs(height) ? width : height)
    : limbSize !== undefined ? limbSize / toleranceY
    : corroboratedSize ? (Math.abs(width) >= Math.abs(height) ? width : height) : 0;
  const horizontal = x > 0 ? "right" : "left";
  // Tilting the camera up moves the subject down in the preview.
  const camera = y > 0 ? "up" : "down";
  const actions: GuidanceAction[] = [
    {
      key: `composition:${horizontal}`, oppositeKey: `composition:${opposites[horizontal]}`,
      actor: "subject", priority: "composition", score: Math.abs(x),
      text: `화면 ${directions[horizontal]}으로 조금 이동해 주세요.`,
    },
    {
      key: `composition:camera-${camera}`, oppositeKey: `composition:camera-${opposites[camera]}`,
      actor: "photographer", priority: "composition", score: Math.abs(y),
      text: `카메라를 살짝 ${directions[camera]}로 향하게 해 주세요.`,
    },
    {
      key: resize > 0 ? "composition:nearer" : "composition:farther",
      oppositeKey: resize > 0 ? "composition:farther" : "composition:nearer",
      actor: "photographer", priority: "composition", score: Math.abs(resize),
      text: resize > 0 ? "카메라를 조금 더 가까이 가져가 주세요." : "카메라를 조금 더 멀리 놓아 주세요.",
    },
  ];
  const ranked = actions.filter(action => (action.score ?? 0) > 1)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  return ranked.length ? ranked : [{
    key: "composition:frame", text: faceSizeDelta === undefined ? "카메라를 움직여 인물의 위치와 크기를 목표 프레임에 맞춰 주세요."
      : "얼굴을 목표 프레임에 맞춰 주세요.",
    actor: "photographer", priority: "composition",
  }];
}

const joints = {
  leftElbow: ["왼팔을", "leftUpperArm", "leftForearm"],
  rightElbow: ["오른팔을", "rightUpperArm", "rightForearm"],
  leftKnee: ["왼쪽 무릎을", "leftThigh", "leftLowerLeg"],
  rightKnee: ["오른쪽 무릎을", "rightThigh", "rightLowerLeg"],
} as const;

const endpoints: Readonly<Record<string, readonly [noun: string, particle: string]>> = {
  leftUpperArm: ["왼쪽 팔꿈치", "를"], rightUpperArm: ["오른쪽 팔꿈치", "를"],
  leftForearm: ["왼손", "을"], rightForearm: ["오른손", "을"],
  leftThigh: ["왼쪽 무릎", "을"], rightThigh: ["오른쪽 무릎", "을"],
  leftLowerLeg: ["왼쪽 발목", "을"], rightLowerLeg: ["오른쪽 발목", "을"],
};

function poseCues(match: LiveMatch, mirror: boolean): GuidanceAction[] {
  const assessment = match.poseAssessment;
  if (assessment.status !== "available" || assessment.result.matched) return [];
  const { jointErrors, segmentErrors, measurements } = assessment.result;
  const suppressed = new Set<string>();
  const actions: GuidanceAction[] = [];
  for (const [part, error] of Object.entries(jointErrors)) {
    const score = error / jointAngleTolerance(part);
    if (!Number.isFinite(score) || score <= 1 || !posePartLabels[part]) continue;
    const base = { actor: "subject", priority: "pose", score, part: `joint:${part}` } as const;
    const joint = joints[part as keyof typeof joints];
    const measured = measurements?.joints[part];
    if (joint) {
      suppressed.add(joint[1]);
      suppressed.add(joint[2]);
    }
    if (joint && measured && measured.confidence >= 0.5) {
      const bend = measured.deltaDegrees < 0;
      actions.push({
        ...base, key: `joint:${part}:${bend ? "bend" : "extend"}`,
        oppositeKey: `joint:${part}:${bend ? "extend" : "bend"}`,
        text: `${joint[0]} 조금 ${bend ? "더 굽혀" : "펴"} 주세요.`,
      });
    } else {
      actions.push({ ...base, key: `joint:${part}`, text: `${posePartLabels[part]} 각도를 레퍼런스에 맞춰 보세요.` });
    }
  }
  for (const [part, error] of Object.entries(segmentErrors ?? {})) {
    const score = error / matchPolicy.segmentDegrees;
    if (!Number.isFinite(score) || score <= 1 || suppressed.has(part) || !posePartLabels[part]) continue;
    const base = { actor: "subject", priority: "pose", score, part: `segment:${part}` } as const;
    const measured = measurements?.segments[part];
    // Near 180° no single stable correction direction can be inferred from a frame.
    if (!measured || measured.confidence < 0.5 || Math.abs(measured.deltaDegrees) > 160 || !endpoints[part]) {
      actions.push({ ...base, key: `segment:${part}`, text: `${posePartLabels[part]} 방향을 레퍼런스에 맞춰 보세요.` });
      continue;
    }
    const x = (measured.targetDirection.x - measured.currentDirection.x) * (mirror ? -1 : 1);
    const y = measured.targetDirection.y - measured.currentDirection.y;
    const direction: Direction = Math.abs(x) >= Math.abs(y) ? (x > 0 ? "right" : "left") : (y > 0 ? "down" : "up");
    const [noun, particle] = endpoints[part];
    const move = direction === "up" ? "조금 올려" : direction === "down" ? "조금 내려" :
      `화면 ${directions[direction]}으로 조금 옮겨`;
    actions.push({
      ...base, key: `segment:${part}:${direction}`, oppositeKey: `segment:${part}:${opposites[direction]}`,
      text: `${noun}${particle} ${move} 주세요.`,
    });
  }
  return actions.sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.key.localeCompare(b.key));
}

export function buildGuidanceCandidates({
  pose, match, orientation, mode, mirror, requireFraming,
}: {
  pose?: PoseData;
  match: LiveMatch;
  orientation: DirectionAssessment & { readonly headCorrection?: "chin-up" | "chin-down" };
  mode: CaptureMode;
  mirror: boolean;
  requireFraming: boolean;
}): GuidanceAction[] {
  const issue = getAnalysisFeedback(pose, match, requireFraming);
  if (issue) return [{ key: `analysis:${issue}`, actor: "system", priority: "blocking", text: issue, personMissing: !pose }];
  if (mode === "full-composition" && match.composition !== "matched") return compositionCues(match, mirror);

  const candidates = poseCues(match, mirror);
  if (candidates.length) return candidates;
  if (match.scope?.kind === "single-limb") return [];
  if (orientation.torso === "not-matched" && (!match.scope ||
    [11, 12, 23, 24].every(index => match.scope?.joints.includes(index)))) {
    return [{ key: "direction:torso", actor: "subject", priority: "direction", text: "어깨와 골반을 함께 돌려 몸통 방향을 레퍼런스에 맞춰 주세요." }];
  }
  if (orientation.head === "not-matched") {
    const correction = orientation.headCorrection;
    return [{
      key: correction ? `direction:${correction}` : "direction:head",
      oppositeKey: correction ? `direction:${correction === "chin-up" ? "chin-down" : "chin-up"}` : undefined,
      actor: "subject", priority: "direction",
      text: correction === "chin-up" ? "턱을 살짝 들어 주세요." : correction === "chin-down"
        ? "턱을 살짝 내려 주세요." : "고개 방향을 레퍼런스에 맞춰 주세요.",
    }];
  }
  return [];
}
