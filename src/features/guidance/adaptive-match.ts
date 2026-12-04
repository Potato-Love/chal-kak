import type { FaceAxis, FaceAxisComparison, FaceComparisonStatus, FaceSample } from "../../types/face";
import { faceAxes } from "../../types/face";
import type { MatchStatus } from "../../types/matching";
import type { FrameAnalysis, ReferenceSelection } from "../../types/reference";
import { autoShootPolicy, isPoseStable } from "../capture/auto-shoot";
import { guideFrame, matchComposition, poseInOutputFrame, projectLandmarks } from "../composition/composition-matcher";
import { assessmentStatus, inFrame, matchPolicy, requiredMatchStatus } from "../matching/match-policy";
import { compareOrientation } from "../orientation/orientation-analyzer";
import { buildGuidanceCandidates, compositionCues, type GuidanceAction } from "./guidance-engine";
import { evaluateLiveMatch } from "./live-match";

export const adaptiveCapturePolicy = {
  maxSampleGapMs: autoShootPolicy.maxSampleGapMs,
  faceIntervalMs: 180,
  faceMaxAgeMs: 250,
  subjectCheckIntervalMs: 400,
  eyeCueHoldMs: 700,
  eyeRetryMs: 800,
  centerTravelRatio: 0.04,
  maxScaleChange: 0.05,
  maxDirectionChangeRatio: 0.5,
} as const;

interface EyeCueObservation {
  readonly issue: "open" | "closed" | "unavailable";
  readonly since: number;
  readonly sampledAt: number;
}

export function observeEyeCue(previous: EyeCueObservation | undefined, match: ReturnType<typeof evaluateAdaptiveMatch>, sampledAt: number): EyeCueObservation | undefined {
  const issue = match.eyes === "unavailable" ? "unavailable" :
    match.eyes === "not-matched" && (match.currentEyes === "open" || match.currentEyes === "closed") ? match.currentEyes : undefined;
  if (!issue) return;
  if (previous?.sampledAt === sampledAt && previous.issue === issue) return previous;
  const uninterrupted = previous?.issue === issue && sampledAt > previous.sampledAt &&
    sampledAt - previous.sampledAt < adaptiveCapturePolicy.maxSampleGapMs;
  return { issue, since: uninterrupted ? previous.since : sampledAt, sampledAt };
}

const tolerances: Record<FaceAxis, number> = {
  yawProxy: matchPolicy.faceYawRatio,
  pitchProxy: matchPolicy.facePitchRatio,
  rollDegrees: matchPolicy.faceRollDegrees,
};

function directionDelta(axis: FaceAxis, target: number, current: number) {
  return axis === "rollDegrees" ? ((target - current + 540) % 360) - 180 : target - current;
}

export function faceComparisonSettings({ reference, faceSettings }: ReferenceSelection) {
  const hasDirection = faceAxes.some(axis => Number.isFinite(reference.face?.direction[axis]));
  const eyes = reference.face?.eyes;
  return {
    direction: hasDirection && (reference.kind === "face-only" || faceSettings?.direction !== false),
    eyes: (eyes === "open" || eyes === "closed") && faceSettings?.eyes !== false,
  };
}

function projectFace(face: FaceSample | undefined, fit: "contain" | "cover"): FaceSample | undefined {
  if (!face) return;
  const { composition, frame, eyeLine, nose } = face;
  const { left, right, top, bottom } = composition.bounds;
  const [a, b, firstEye, secondEye, projectedNose] = projectLandmarks({
    frame, landmarks: [{ x: left, y: top }, { x: right, y: bottom }, ...eyeLine, ...(nose ? [nose] : [])],
  }, fit);
  if (!inFrame(firstEye) || !inFrame(secondEye)) return;
  const bounds = { left: Math.max(0, a.x), top: Math.max(0, a.y), right: Math.min(1, b.x), bottom: Math.min(1, b.y) };
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;
  if (width <= 0 || height <= 0) return;
  const direction = { ...face.direction };
  for (const axis of faceAxes) {
    const anchors = face.directionAnchors?.[axis];
    if (anchors && !projectLandmarks({ frame, landmarks: anchors }, fit).every(point => inFrame(point))) delete direction[axis];
  }
  const eyes = face.eyeStateAnchors && !projectLandmarks({ frame, landmarks: face.eyeStateAnchors }, fit).every(point => inFrame(point))
    ? "unknown" : face.eyes;
  return {
    ...face, frame: guideFrame, direction, eyes,
    eyeLine: [firstEye, secondEye], nose: inFrame(projectedNose) ? projectedNose : undefined,
    eyeSpan: Math.hypot((secondEye.x - firstEye.x) * guideFrame.width, (secondEye.y - firstEye.y) * guideFrame.height) /
      Math.hypot(guideFrame.width, guideFrame.height),
    composition: {
      bounds, width, height, centerX: (bounds.left + bounds.right) / 2, centerY: (bounds.top + bounds.bottom) / 2,
      margins: { left: bounds.left, top: bounds.top, right: 1 - bounds.right, bottom: 1 - bounds.bottom },
    },
  };
}

function statusFor(statuses: readonly MatchStatus[]): MatchStatus {
  return statuses.includes("unavailable") ? "unavailable" : statuses.includes("not-matched") ? "not-matched" : "matched";
}

export function evaluateAdaptiveMatch(selection: ReferenceSelection, frame?: FrameAnalysis) {
  const { reference, mode } = selection;
  const faceOnly = reference.kind === "face-only";
  const current = frame?.multipleSubjects ? undefined : frame;
  const body = faceOnly ? undefined : evaluateLiveMatch(reference, current?.pose, mode);
  const settings = faceComparisonSettings(selection);
  const targetFace = projectFace(reference.face, "contain");
  const currentFace = projectFace(current?.face, "cover");
  const axes: Partial<Record<FaceAxis, FaceAxisComparison>> = {};
  for (const axis of faceAxes) {
    const target = reference.face?.direction[axis];
    if (target === undefined || !Number.isFinite(target)) continue;
    const value = settings.direction ? currentFace?.direction[axis] : undefined;
    const measured = value !== undefined && Number.isFinite(value);
    const error = measured ? directionDelta(axis, target, value) : undefined;
    const tolerance = tolerances[axis];
    axes[axis] = {
      target, current: measured ? value : undefined, error, tolerance,
      status: error === undefined ? "unavailable" : Math.abs(error) <= tolerance ? "matched" : "not-matched",
    };
  }
  const comparisons = Object.values(axes);
  const faceDirection: FaceComparisonStatus = !comparisons.length ? "excluded" :
    !settings.direction ? "disabled" : statusFor(comparisons.map(axis => axis.status));
  const targetEyes = reference.face?.eyes;
  const currentEyes = currentFace?.eyes;
  const eyes: FaceComparisonStatus = targetEyes !== "open" && targetEyes !== "closed" ? "excluded" :
    !settings.eyes ? "disabled" :
    !currentEyes || currentEyes === "unknown" ? "unavailable" : currentEyes === targetEyes ? "matched" : "not-matched";
  const compositionAssessment = body?.compositionAssessment ?? matchComposition(targetFace?.composition, currentFace?.composition);
  const composition = assessmentStatus(compositionAssessment);
  const baseStatus = body?.status ?? requiredMatchStatus(mode, faceDirection === "excluded" || faceDirection === "disabled"
    ? "unavailable" : faceDirection, composition);
  const status = frame?.multipleSubjects ? "unavailable" :
    body && settings.direction ? statusFor([baseStatus, faceDirection as MatchStatus]) : baseStatus;
  return {
    body, settings, axes, faceDirection, eyes, targetEyes, currentEyes, status, composition, compositionAssessment,
    targetFace, currentFace, pose: body?.pose ?? "unavailable" as const,
    poseAssessment: body?.poseAssessment ?? { status: "unavailable" as const },
    points: body?.points ?? [],
    targetBounds: faceOnly ? targetFace?.composition : body?.targetBounds,
    currentBounds: faceOnly ? currentFace?.composition : body?.currentBounds,
    scope: body?.scope, missing: body?.missing ?? [],
    autoShootMatch: status === "matched" && (body?.autoShootMatch ?? !!currentFace),
  };
}

function faceCues(match: ReturnType<typeof evaluateAdaptiveMatch>, mirror: boolean, sustainedEyes: boolean): GuidanceAction[] {
  if (match.faceDirection === "unavailable") {
    return [{
      key: "face:visibility", actor: "system", priority: "blocking",
      text: "얼굴 방향을 확인할 수 있도록 얼굴을 화면에 넣고 가림과 조명을 확인해 주세요.",
    }];
  }
  if (match.faceDirection === "not-matched") {
    return faceAxes.flatMap<GuidanceAction>(axis => {
      const measurement = match.axes[axis];
      if (measurement?.status !== "not-matched" || measurement.error === undefined) return [];
      const positive = measurement.error * (axis !== "pitchProxy" && mirror ? -1 : 1) > 0;
      const side = positive ? "오른쪽" : "왼쪽";
      return [{
        key: `face:${axis}:${positive}`, oppositeKey: `face:${axis}:${!positive}`,
        actor: "subject", priority: "direction", score: Math.abs(measurement.error) / measurement.tolerance,
        text: axis === "pitchProxy" ? (positive ? "턱을 살짝 내려 주세요." : "턱을 살짝 들어 주세요.") :
          `고개를 화면 ${side}으로 조금 ${axis === "yawProxy" ? "돌려" : "기울여"} 주세요.`,
      }];
    }).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  }
  if (sustainedEyes && match.eyes === "unavailable") return [{
    key: "face:eyes:visibility", priority: "direction", actor: "system",
    text: "눈 상태를 확인할 수 있도록 얼굴을 화면에 넣고 가림과 조명을 확인해 주세요.",
  }];
  return sustainedEyes && match.eyes === "not-matched" ? [{
    key: `face:eyes:${match.targetEyes}`, priority: "direction", actor: "subject",
    text: match.targetEyes === "open" ? "눈을 떠 주세요." : "눈을 살짝 감아 주세요.",
  }] : [];
}

export function buildAdaptiveGuidance(
  selection: ReferenceSelection, frame: FrameAnalysis, match: ReturnType<typeof evaluateAdaptiveMatch>,
  mirror: boolean, requireFraming: boolean, sustainedEyes: boolean,
): GuidanceAction[] {
  const { reference, mode } = selection;
  if (frame.multipleSubjects) return [{
    key: "analysis:subjects", actor: "system", priority: "blocking", text: "한 명만 화면에 나오도록 위치를 조정해 주세요.",
  }];
  if (!match.body) {
    if (!match.currentFace || match.faceDirection === "unavailable") return faceCues(match, mirror, false);
    if (mode === "full-composition" && match.composition !== "matched") {
      const { targetFace, currentFace } = match;
      const span = targetFace ? targetFace.eyeSpan - currentFace.eyeSpan : 0;
      const width = targetFace ? targetFace.composition.width - currentFace.composition.width : 0;
      const height = targetFace ? targetFace.composition.height - currentFace.composition.height : 0;
      const corroborated = match.faceDirection === "matched" && Math.abs(span) >= 0.015 &&
        Math.sign(span) === Math.sign(width) && Math.sign(span) === Math.sign(height);
      const cues = compositionCues(match, mirror, corroborated ? span : null);
      // With an orientation mismatch, correct the head before issuing an uncorroborated scale cue.
      if (match.faceDirection === "matched" || cues.some(cue => cue.key !== "composition:frame")) return cues;
    }
    return faceCues(match, mirror, sustainedEyes);
  }
  const pose = frame.pose;
  const orientation = compareOrientation(reference.pose, poseInOutputFrame(pose));
  const bodyCues = buildGuidanceCandidates({
    pose, match: match.body, orientation: {
      ...orientation, head: reference.kind === "hybrid" ? "unavailable" : orientation.head,
    }, mode, mirror, requireFraming,
  });
  if (bodyCues[0]?.priority === "blocking") return bodyCues;
  if (match.faceDirection === "unavailable") return faceCues(match, mirror, false);
  return bodyCues.length ? bodyCues : faceCues(match, mirror, sustainedEyes);
}

export function stableAdaptiveFrame(selection: ReferenceSelection, before: FrameAnalysis, after: FrameAnalysis): boolean {
  const { reference } = selection;
  if (before.multipleSubjects || after.multipleSubjects) return false;
  const faceOnly = reference.kind === "face-only";
  if (!faceOnly && (!before.pose || !after.pose || !isPoseStable(before.pose, after.pose, reference.scope?.joints))) return false;
  if (!faceComparisonSettings(selection).direction) return !faceOnly;
  const a = before.face;
  const b = after.face;
  if (!a || !b || a.frame.width !== b.frame.width || a.frame.height !== b.frame.height) return false;
  if (!faceAxes.every(axis => {
    if (!Number.isFinite(reference.face?.direction[axis])) return true;
    const original = a.direction[axis];
    const current = b.direction[axis];
    return original !== undefined && current !== undefined &&
      Math.abs(directionDelta(axis, original, current)) <= tolerances[axis] * adaptiveCapturePolicy.maxDirectionChangeRatio;
  })) return false;
  if (!faceOnly) return true;
  const { width, height } = a.frame;
  const size = Math.hypot(a.composition.width * width, a.composition.height * height);
  const distance = (p: { x: number; y: number }, q: { x: number; y: number }) =>
    Math.hypot((p.x - q.x) * width, (p.y - q.y) * height);
  const limit = size * adaptiveCapturePolicy.centerTravelRatio;
  return distance({ x: a.composition.centerX, y: a.composition.centerY },
    { x: b.composition.centerX, y: b.composition.centerY }) <= limit &&
    Math.abs(b.eyeSpan - a.eyeSpan) <= a.eyeSpan * adaptiveCapturePolicy.maxScaleChange &&
    a.eyeLine.every((point, i) => distance(point, b.eyeLine[i]) <= limit) &&
    !!a.nose && !!b.nose && distance(a.nose, b.nose) <= limit;
}
