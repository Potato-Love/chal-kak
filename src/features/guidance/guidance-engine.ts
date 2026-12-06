import type { CaptureMode, MatchSnapshot } from "../../types/capture";
import { torsoAxes, type DirectionAssessment } from "../../types/capture-diagnostics";
import { bodyScaleCorrection } from "../composition/scale-guidance";
import type { PoseData } from "../../types/pose";
import { isAdvisoryJointAngle, jointAngleTolerance, matchPolicy, segmentAngleTolerance, withinAngleTolerance } from "../matching/match-policy";
import { poseAngles, poseSegments } from "../pose/pose-matcher";
import type { GuidanceEvidence, GuidanceVisual, GuideMovement, GuidePoint } from "../../types/guidance";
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
  readonly advisory?: boolean;
  readonly visual?: GuidanceVisual;
  readonly evidence?: GuidanceEvidence;
  /** Clock of the inference supplying quantitative evidence. */
  readonly observedAt?: number;
  readonly expiresAt?: number;
  /** Candidates that may help resolve the same correction when it stops progressing. */
  readonly correctionGroup?: string;
  /** Eligible only after one of these specific actions stalls. */
  readonly retryFor?: readonly string[];
}

const directions = { left: "왼쪽", right: "오른쪽", up: "위", down: "아래" } as const;
const opposites = { left: "right", right: "left", up: "down", down: "up" } as const;
const movement = ["right", "down-right", "down", "down-left", "left", "up-left", "up", "up-right"] as const;
const diagonalLabels: Record<string, string> = {
  "up-left": "왼쪽 위", "up-right": "오른쪽 위", "down-left": "왼쪽 아래", "down-right": "오른쪽 아래",
};
export function endpointMovement(current: GuidePoint, target: GuidePoint, mirror: boolean) {
  const angle = Math.atan2(target.y - current.y, (target.x - current.x) * (mirror ? -1 : 1));
  const sector = (Math.round(angle / (Math.PI / 4)) + 8) % 8;
  return { direction: movement[sector], opposite: movement[(sector + 4) % 8] };
}
function moveEndpoint(direction: GuideMovement) {
  if (direction === "up") return "조금 올려";
  if (direction === "down") return "조금 내려";
  if (direction === "left" || direction === "right") return `화면 ${directions[direction]}으로 조금 옮겨`;
  return `화면 ${diagonalLabels[direction]}로 조금 옮겨`;
}

export function compositionCues(
  match: Pick<LiveMatch, "targetBounds" | "currentBounds" | "composition">,
  mirror: boolean,
  sizeDelta?: number,
  faceOnly = false,
): GuidanceAction[] {
  const { targetBounds: target, currentBounds: current } = match;
  if (match.composition !== "not-matched" || !current || !target) return [];
  const { compositionX: toleranceX, compositionY: toleranceY } = matchPolicy;
  const x = (target.centerX - current.centerX) / toleranceX * (mirror ? -1 : 1);
  const y = (target.centerY - current.centerY) / toleranceY;
  const resize = (sizeDelta ?? 0) / toleranceY;
  const horizontal = x > 0 ? "right" : "left";
  // Tilting the camera up moves the subject down in the preview.
  const camera = y > 0 ? "up" : "down";
  const actions: GuidanceAction[] = [
    {
      key: `composition:${horizontal}`, oppositeKey: `composition:${opposites[horizontal]}`,
      actor: "subject", priority: "composition", correctionGroup: "composition", score: Math.abs(x),
      text: `화면 ${directions[horizontal]}으로 조금 이동해 주세요.`,
      visual: { kind: "subject-move", direction: horizontal },
      evidence: { space: "capture-frame", unit: "image-ratio", target: target.centerX, current: current.centerX, normalizedError: Math.abs(x) },
    },
    {
      key: `composition:camera-${camera}`, oppositeKey: `composition:camera-${opposites[camera]}`,
      actor: "photographer", priority: "composition", correctionGroup: "composition", score: Math.abs(y),
      text: `카메라를 살짝 ${directions[camera]}로 향하게 해 주세요.`,
      visual: { kind: "camera-tilt", direction: camera },
      evidence: { space: "capture-frame", unit: "image-ratio", target: target.centerY, current: current.centerY, normalizedError: Math.abs(y) },
    },
    {
      key: resize > 0 ? "composition:nearer" : "composition:farther",
      oppositeKey: resize > 0 ? "composition:farther" : "composition:nearer",
      actor: "photographer", priority: "composition", correctionGroup: "composition", score: Math.abs(resize),
      text: resize > 0 ? "카메라를 조금 더 가까이 가져가 주세요." : "카메라를 조금 더 멀리 놓아 주세요.",
      visual: { kind: "camera-distance", direction: resize > 0 ? "toward" : "away" },
      evidence: { space: "capture-frame", unit: "image-ratio", normalizedError: Math.abs(resize) },
    },
  ];
  const ranked = actions.filter(action => (action.score ?? 0) > 1)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  return ranked.length ? ranked : [{
    key: "composition:frame", text: faceOnly ? "얼굴을 목표 프레임에 맞춰 주세요."
      : "카메라를 움직여 인물의 위치와 크기를 목표 프레임에 맞춰 주세요.",
    actor: "photographer", priority: "composition", visual: { kind: "framing", region: faceOnly ? "face" : "body" },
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

function limbGroup(part: string) {
  const side = part.startsWith("left") ? "left" : "right";
  if (/Elbow|Arm/i.test(part)) return `pose:${side}:arm`;
  if (/Knee|Hip|Thigh|LowerLeg/.test(part)) return `pose:${side}:leg`;
}

export function poseCues(match: {
  poseAssessment: MatchSnapshot["pose"];
  scope?: MatchSnapshot["scope"];
}, mirror: boolean, options?: { readonly alternatives?: boolean; readonly torso?: DirectionAssessment["torsoAxes"] }): GuidanceAction[] {
  const assessment = match.poseAssessment;
  if (assessment.status !== "available") return [];
  const { jointErrors, segmentErrors, measurements } = assessment.result;
  const suppressed = new Map<string, string>();
  const actions: GuidanceAction[] = [];
  for (const [part, error] of Object.entries(jointErrors)) {
    const advisory = isAdvisoryJointAngle(part);
    const tolerance = jointAngleTolerance(part);
    const score = error / tolerance;
    if (!Number.isFinite(score) || (advisory ? score < 1 : assessment.result.matched || withinAngleTolerance(error, tolerance)) || !posePartLabels[part]) continue;
    const chain = poseAngles.find(([key]) => key === part);
    if (!chain) continue;
    const [, a, b, c] = chain;
    const base = { actor: "subject", priority: "pose", advisory, score, part: `joint:${part}`, correctionGroup: limbGroup(part) } as const;
    const visual = { kind: "joint", joints: [a, b, c] } as const;
    const joint = joints[part as keyof typeof joints];
    const measured = measurements?.joints[part];
    if (joint && measured && measured.confidence >= 0.5) {
      const bend = measured.deltaDegrees < 0;
      const sweep = measured.currentSweepDegrees;
      // A nearly straight or folded joint does not establish a safe rotational side.
      const turn = sweep !== undefined && Math.abs(sweep) >= 12 && Math.abs(sweep) <= 168
        ? (sweep * measured.deltaDegrees * (mirror ? -1 : 1) > 0 ? "clockwise" : "counterclockwise") : undefined;
      actions.push({
        ...base, key: `joint:${part}:${bend ? "bend" : "extend"}`,
        oppositeKey: `joint:${part}:${bend ? "extend" : "bend"}`,
        text: `${joint[0]} 조금 ${bend ? "더 굽혀" : "펴"} 주세요.`,
        visual: { ...visual, motion: bend ? "bend" : "extend", turn, currentDegrees: measured.currentDegrees,
          targetDegrees: measured.targetDegrees, deltaDegrees: turn ? Math.abs(measured.deltaDegrees) * (turn === "clockwise" ? 1 : -1) : undefined },
        evidence: { space: "source-image", unit: "degrees", target: measured.targetDegrees, current: measured.currentDegrees,
          normalizedError: score, confidence: measured.confidence },
      });
    } else {
      const side = part.startsWith("left") ? "left" : "right";
      const thigh = part.endsWith("Hip") ? measurements?.segments[`${side}Thigh`] : undefined;
      const sweep = measured?.currentSweepDegrees;
      const projectedDelta = sweep !== undefined && measured && Math.abs(sweep) >= 12 && Math.abs(sweep) <= 168
        ? Math.sign(sweep) * measured.deltaDegrees : undefined;
      if (options?.torso?.lean.status === "matched" && thigh && measured && projectedDelta !== undefined &&
        Math.min(measured.confidence, thigh.confidence) >= 0.5 &&
        Math.abs(thigh.deltaDegrees) <= 160 && Math.abs(thigh.deltaDegrees - projectedDelta) <= segmentAngleTolerance(`${side}Thigh`, match.scope?.kind) &&
        Math.sign(thigh.deltaDegrees) === Math.sign(projectedDelta)) {
        const { direction, opposite } = endpointMovement(thigh.currentDirection, thigh.targetDirection, mirror);
        actions.push({
          ...base, key: `joint:${part}:${direction}`, oppositeKey: `joint:${part}:${opposite}`,
          text: `${side === "left" ? "왼쪽" : "오른쪽"} 무릎을 ${moveEndpoint(direction)} 주세요.`,
          visual: { kind: "segment", joints: [b, c], direction, targetDirection: thigh.targetDirection },
          evidence: { space: "source-image", unit: "degrees", target: measured.targetDegrees, current: measured.currentDegrees,
            normalizedError: score, confidence: Math.min(measured.confidence, thigh.confidence) },
        });
      } else {
        actions.push({ ...base, key: `joint:${part}`, visual, text: `${posePartLabels[part]} 각도를 레퍼런스에 맞춰 보세요.` });
      }
    }
    if (joint) {
      suppressed.set(joint[1], actions[actions.length - 1].key);
      suppressed.set(joint[2], actions[actions.length - 1].key);
    }
  }
  for (const [part, error] of Object.entries(segmentErrors ?? {})) {
    if (assessment.result.matched) continue;
    const tolerance = segmentAngleTolerance(part, match.scope?.kind);
    const score = error / tolerance;
    const parent = suppressed.get(part);
    if (!Number.isFinite(score) || withinAngleTolerance(error, tolerance) || (parent && !options?.alternatives) || !posePartLabels[part]) continue;
    const segment = poseSegments.find(([key]) => key === part);
    if (!segment) continue;
    const [, from, to] = segment;
    const base = { actor: "subject", priority: "pose", score, part: `segment:${part}`, correctionGroup: limbGroup(part) } as const;
    const visual = { kind: "segment", joints: [from, to] } as const;
    const measured = measurements?.segments[part];
    // Near 180° no single stable correction direction can be inferred from a frame.
    if (!measured || measured.confidence < 0.5 || Math.abs(measured.deltaDegrees) > 160 || !endpoints[part]) {
      if (parent) continue;
      actions.push({ ...base, key: `segment:${part}`, visual, text: `${posePartLabels[part]} 방향을 레퍼런스에 맞춰 보세요.` });
      continue;
    }
    const { direction, opposite } = endpointMovement(measured.currentDirection, measured.targetDirection, mirror);
    const [noun, particle] = endpoints[part];
    actions.push({
      ...base, key: `segment:${part}:${direction}`, oppositeKey: `segment:${part}:${opposite}`,
      retryFor: parent ? [parent] : undefined,
      text: `${noun}${particle} ${moveEndpoint(direction)} 주세요.`,
      visual: { ...visual, direction, targetDirection: measured.targetDirection },
      evidence: { space: "source-image", unit: "degrees", target: measured.targetDegrees, current: measured.currentDegrees,
        normalizedError: score, confidence: measured.confidence },
    });
  }
  return actions.sort((a, b) => Number(!!a.advisory) - Number(!!b.advisory) || Number(!!a.retryFor) - Number(!!b.retryFor) || (b.score ?? 0) - (a.score ?? 0) || a.key.localeCompare(b.key));
}

export function torsoCues(axes: DirectionAssessment["torsoAxes"], mirror: boolean): GuidanceAction[] {
  return torsoAxes.flatMap<GuidanceAction>(axis => {
    const measurement = axes?.[axis];
    if (measurement?.status !== "not-matched" || measurement.error === undefined || measurement.target === undefined) return [];
    const { error, tolerance, leftOnScreenRight } = measurement;
    // A near-opposite axis has no reliable one-step correction.
    if (Math.abs(error) >= (axis === "yaw" ? 90 : 70)) return [];
    const positive = error > 0;
    let text: string;
    let visual: GuidanceVisual;
    if (axis === "lean") {
      const screenRight = positive !== mirror;
      text = `상체를 화면 ${screenRight ? "오른쪽" : "왼쪽"}으로 살짝 기울여 주세요.`;
      visual = { kind: "torso-lean", direction: screenRight ? "right" : "left", targetDegrees: measurement.target };
    } else {
      if (leftOnScreenRight === undefined) return [];
      const side = positive === leftOnScreenRight ? "오른쪽" : "왼쪽";
      const shoulder = side === "왼쪽" ? 11 : 12;
      text = `${side} 어깨를 ${axis === "yaw" ? "조금 앞으로 보내" : "살짝 올려"} 주세요.`;
      visual = axis === "yaw"
        ? { kind: "torso-yaw", shoulder, direction: positive !== mirror ? "right" : "left",
          targetDegrees: measurement.target, currentDegrees: measurement.current }
        : { kind: "shoulder-tilt", shoulder, targetDegrees: measurement.target };
    }
    return [{
      key: `torso:${axis}:${positive}`, oppositeKey: `torso:${axis}:${!positive}`,
      actor: "subject", priority: "direction", advisory: true, correctionGroup: "torso", text, score: Math.abs(error) / tolerance, visual,
      evidence: { space: axis === "yaw" ? "camera-3d" : "source-image", unit: "degrees",
        target: measurement.target, current: measurement.current, normalizedError: Math.abs(error) / tolerance },
    }];
  }).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
}

export function bodyCompositionDistance(match: LiveMatch, orientation: DirectionAssessment) {
  if (match.pose !== "matched" || Object.values(orientation.torsoAxes ?? {}).some(axis => axis.status === "not-matched") ||
      !match.targetBounds || !match.currentBounds) return;
  return bodyScaleCorrection(match.targetPoints, match.currentPoints, match.targetBounds, match.currentBounds, match.scope);
}

export function buildGuidanceCandidates({
  pose, match, orientation, mode, mirror, requireFraming, includeAlternatives = false,
}: {
  pose?: PoseData;
  match: LiveMatch;
  orientation: DirectionAssessment & { readonly headYaw?: "left" | "right" };
  mode: CaptureMode;
  mirror: boolean;
  requireFraming: boolean;
  includeAlternatives?: boolean;
}): GuidanceAction[] {
  const issue = getAnalysisFeedback(pose, match, requireFraming);
  if (issue) return [{ key: `analysis:${issue}`, actor: "system", priority: "blocking", text: issue, personMissing: !pose, visual: { kind: "framing", region: "body" } }];
  const candidates = poseCues(match, mirror, { alternatives: includeAlternatives, torso: orientation.torsoAxes });
  const composition = mode === "full-composition" && match.composition !== "matched"
    ? compositionCues(match, mirror, bodyCompositionDistance(match, orientation)) : [];
  const torso = match.scope?.kind === "single-limb" ? [] : torsoCues(orientation.torsoAxes, mirror);
  if (composition.length && composition[0].key !== "composition:frame") {
    if (!includeAlternatives || !match.targetBounds || !match.currentBounds) return composition;
    const widthMismatch = Math.abs(match.targetBounds.width - match.currentBounds.width) > matchPolicy.compositionX;
    const heightMismatch = Math.abs(match.targetBounds.height - match.currentBounds.height) > matchPolicy.compositionY;
    const horizontalCauses = widthMismatch ? candidates.filter(cue => cue.correctionGroup?.endsWith(":arm")) : [];
    const verticalCauses = heightMismatch ? candidates.filter(cue => cue.correctionGroup?.endsWith(":leg")) : [];
    const alternates = new Map<string, GuidanceAction>();
    for (const cue of [
      ...asRetryCandidates([...horizontalCauses, ...torso.filter(cue =>
        cue.visual?.kind === "torso-lean" || widthMismatch && cue.visual?.kind === "torso-yaw")],
        composition.filter(cue => cue.visual?.kind === "subject-move")),
      ...asRetryCandidates([...verticalCauses, ...torso.filter(cue => heightMismatch && cue.visual?.kind === "torso-lean")],
        composition.filter(cue => cue.visual?.kind === "camera-tilt")),
    ]) alternates.set(cue.key, { ...cue, retryFor: [...(alternates.get(cue.key)?.retryFor ?? []), ...cue.retryFor] });
    return [...composition, ...alternates.values()];
  }
  // A box without a supported direction can be changed by posture itself.
  if (composition.length) {
    const measuredPose = candidates.filter(cue => cue.evidence && !cue.advisory);
    return measuredPose.length ? measuredPose : torso.length ? torso : candidates.some(cue => !cue.advisory) ? candidates.filter(cue => !cue.advisory) : composition;
  }
  if (candidates.length) return candidates;
  if (torso.length) return torso;
  if (match.scope?.kind === "single-limb") return [];
  if (!orientation.torsoAxes && orientation.torso === "not-matched" && (!match.scope ||
    [11, 12, 23, 24].every(index => match.scope?.joints.includes(index)))) {
    return [{ key: "direction:torso", advisory: true, actor: "subject", priority: "direction", text: "어깨와 골반을 함께 돌려 몸통 방향을 레퍼런스에 맞춰 주세요." }];
  }
  if (orientation.head === "not-matched") {
    const yaw = orientation.headYaw;
    return [{
      key: yaw ? `direction:head:${yaw}` : "direction:head",
      oppositeKey: yaw ? `direction:head:${opposites[yaw]}` : undefined,
      actor: "subject", priority: "direction", advisory: true, visual: { kind: "pose-head", direction: yaw },
      text: yaw ? `고개를 화면 ${directions[yaw]}으로 조금 돌려 주세요.` : "고개 방향을 레퍼런스에 맞춰 주세요.",
    }];
  }
  return [];
}

/** A related alternate carries evidence but stays outside ordinary ranking. */
export function asRetryCandidates(candidates: readonly GuidanceAction[], primary: readonly GuidanceAction[]) {
  if (!primary.length) return [];
  return candidates.filter(cue => cue.evidence && !cue.retryFor).map(cue => ({ ...cue, retryFor: primary.map(action => action.key) }));
}
