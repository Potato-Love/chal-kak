import type { FaceAxis, FaceAxisComparison, FaceComparisonStatus, FaceSample } from "../../types/face";
import { corroboratedScale } from "../composition/scale-guidance";
import { faceAxes } from "../../types/face";
import type { MatchStatus } from "../../types/matching";
import type { FrameAnalysis, ReferenceSelection } from "../../types/reference";
import { autoShootPolicy, isPoseStable, type CaptureAlignment } from "../capture/auto-shoot";
import { guideFrame, matchComposition, poseInOutputFrame, projectLandmarks } from "../composition/composition-matcher";
import { assessmentStatus, captureMatchTolerance, inFrame, isAdvisoryJointAngle, jointAngleTolerance, matchPolicy, requiredMatchStatus, segmentAngleTolerance, withinAngleTolerance } from "../matching/match-policy";
import { requiredPoseJoints } from "../pose/pose-matcher";
import { analyzeBody3D } from "../pose/body-local-3d-comparator";
import { depthCues } from "./depth-guidance";
import { compareOrientation, poseHeadYawCorrection } from "../orientation/orientation-analyzer";
import { asRetryCandidates, buildGuidanceCandidates, compositionCues, type GuidanceAction } from "./guidance-engine";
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
  // Compare consecutive face samples independently of reference match tolerances.
  maxDirectionChange: { yawProxy: 0.030, pitchProxy: 0.0375, rollDegrees: 4.25 },
} as const;

interface EyeCueObservation {
  readonly issue: "mismatch" | "unavailable";
  readonly since: number;
  readonly sampledAt: number;
}

export function observeEyeCue(previous: EyeCueObservation | undefined, match: ReturnType<typeof evaluateAdaptiveMatch>, sampledAt: number): EyeCueObservation | undefined {
  const issue = match.eyes === "unavailable" ? "unavailable" :
    match.eyes === "not-matched" ? "mismatch" : undefined;
  if (!issue) return;
  if (previous?.sampledAt === sampledAt && previous.issue === issue) return previous;
  const uninterrupted = previous?.issue === issue && sampledAt > previous.sampledAt &&
    sampledAt - previous.sampledAt < adaptiveCapturePolicy.maxSampleGapMs;
  return { issue, since: uninterrupted ? previous.since : sampledAt, sampledAt };
}

export function sustainedEyeIssue(observation?: EyeCueObservation) {
  return !!observation && observation.sampledAt - observation.since >= adaptiveCapturePolicy.eyeCueHoldMs;
}

export function adaptiveAutoSample(
  settings: Pick<ReturnType<typeof evaluateAdaptiveMatch>, "settings">["settings"],
  alignment: CaptureAlignment, faceTime?: number, lastFaceTime?: number,
): "reset" | "wait" | "observe" {
  if (alignment !== "matched" && alignment !== "acceptable" && alignment !== "near") return "reset";
  // A near body sample must pause the clock even between independent face inferences.
  if (alignment === "near" || (!settings.direction && !settings.eyes)) return "observe";
  return faceTime !== undefined && faceTime !== lastFaceTime ? "observe" : "wait";
}

const captureFaceTolerance: Record<FaceAxis, number> = {
  yawProxy: captureMatchTolerance.faceYawRatio,
  pitchProxy: captureMatchTolerance.facePitchRatio,
  rollDegrees: captureMatchTolerance.faceRollDegrees,
};

export function autoFrameAlignment(
  selection: ReferenceSelection, match: ReturnType<typeof evaluateAdaptiveMatch>,
): Exclude<CaptureAlignment, "movement" | "eyes"> {
  if (match.autoShootMatch) return "matched";
  if (match.status === "unavailable" || match.body?.clippedHeadOrFeet || match.missing.length ||
      (match.body && !match.scope && !match.currentBounds)) return "analysis";

  const measurements: [error: number, tolerance: number][] = [];
  if (match.body) {
    if (match.poseAssessment.status !== "available") return "analysis";
    const { jointErrors, segmentErrors } = match.poseAssessment.result;
    for (const [key, error] of Object.entries(jointErrors)) {
      if (!isAdvisoryJointAngle(key)) measurements.push([error, jointAngleTolerance(key, captureMatchTolerance)]);
    }
    for (const [key, error] of Object.entries(segmentErrors ?? {})) {
      measurements.push([error, segmentAngleTolerance(key, match.scope?.kind, captureMatchTolerance)]);
    }
  }
  let framing: [error: number, tolerance: number][] = [];
  if (selection.mode === "full-composition") {
    if (match.compositionAssessment.status !== "available") return "analysis";
    const { edgeErrors, limbSizeDelta } = match.compositionAssessment.result;
    if (!edgeErrors) return "analysis";
    framing = [[edgeErrors.left, matchPolicy.compositionX], [edgeErrors.right, matchPolicy.compositionX],
      [edgeErrors.top, matchPolicy.compositionY], [edgeErrors.bottom, matchPolicy.compositionY]];
    if (limbSizeDelta !== undefined) framing.push([limbSizeDelta, matchPolicy.compositionY]);
  }
  if (match.settings.direction) {
    for (const axis of faceAxes) {
      const comparison = match.axes[axis];
      if (!comparison) continue;
      if (comparison.error === undefined) return "analysis";
      measurements.push([comparison.error, captureFaceTolerance[axis]]);
    }
  }
  if (!measurements.length || measurements.some(([error]) => !Number.isFinite(error))) return "analysis";
  const within = (factor: number) =>
    measurements.every(([error, tolerance]) => withinAngleTolerance(error, tolerance * factor)) &&
    framing.every(([error, tolerance]) => Math.abs(error) <= tolerance * factor);
  if (within(1)) return "acceptable";
  return within(autoShootPolicy.nearMatchMultiplier) ? "near" : "alignment";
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
      status: error === undefined ? "unavailable" : withinAngleTolerance(error, tolerance) ? "matched" : "not-matched",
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

export function faceCues(match: Pick<ReturnType<typeof evaluateAdaptiveMatch>,
  "faceDirection" | "axes" | "targetEyes" | "eyes">, mirror: boolean, sustainedEyes: boolean): GuidanceAction[] {
  if (match.faceDirection === "unavailable") {
    return [{
      key: "face:visibility", actor: "system", priority: "blocking", visual: { kind: "framing", region: "face" },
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
        actor: "subject", priority: "direction", correctionGroup: "face-orientation", score: Math.abs(measurement.error) / measurement.tolerance,
        visual: axis === "yawProxy" ? { kind: "face-yaw", direction: positive ? "right" : "left" } :
          axis === "pitchProxy" ? { kind: "face-pitch", direction: positive ? "down" : "up" } :
          { kind: "face-roll", direction: positive ? "clockwise" : "counterclockwise" },
        evidence: { space: "source-image", unit: axis === "rollDegrees" ? "degrees" : "image-ratio",
          target: measurement.target, current: measurement.current, normalizedError: Math.abs(measurement.error) / measurement.tolerance },
        text: axis === "pitchProxy" ? (positive ? "턱을 살짝 내려 주세요." : "턱을 살짝 들어 주세요.") :
          axis === "yawProxy" ? `고개를 화면에 보이는 얼굴의 ${side}으로 조금 돌려 주세요.` :
            `고개를 화면 ${side}으로 조금 기울여 주세요.`,
      }];
    }).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  }
  return eyeCues(match, sustainedEyes);
}

export function eyeCues(match: Pick<ReturnType<typeof evaluateAdaptiveMatch>, "eyes" | "targetEyes">,
  sustainedEyes: boolean): GuidanceAction[] {
  if (sustainedEyes && match.eyes === "unavailable") return [{
    key: "face:eyes:visibility", priority: "direction", actor: "system", visual: { kind: "eyes", state: "unavailable" },
    text: "눈 상태를 확인할 수 있도록 얼굴을 화면에 넣고 가림과 조명을 확인해 주세요.",
  }];
  return sustainedEyes && match.eyes === "not-matched" && (match.targetEyes === "open" || match.targetEyes === "closed") ? [{
    key: `face:eyes:${match.targetEyes}`, priority: "direction", actor: "subject", visual: { kind: "eyes", state: match.targetEyes },
    text: match.targetEyes === "open" ? "양쪽 눈을 떠 주세요." : "양쪽 눈을 감아 주세요.",
  }] : [];
}

export function faceCompositionDistance({ targetFace, currentFace, faceDirection }: ReturnType<typeof evaluateAdaptiveMatch>) {
  if (faceDirection !== "matched" || !targetFace || !currentFace) return;
  const scale = (face: FaceSample) => ({
    eyes: face.eyeSpan * Math.hypot(guideFrame.width / guideFrame.height, 1),
    width: face.composition.width * guideFrame.width / guideFrame.height,
    height: face.composition.height,
  });
  return corroboratedScale(scale(targetFace), scale(currentFace));
}

export function buildAdaptiveGuidance(
  selection: ReferenceSelection, frame: FrameAnalysis, match: ReturnType<typeof evaluateAdaptiveMatch>,
  mirror: boolean, requireFraming: boolean, sustainedEyes: boolean, suppressAdvisory = false,
): GuidanceAction[] {
  const { reference, mode } = selection;
  if (frame.multipleSubjects) return [{
    key: "analysis:subjects", actor: "system", priority: "blocking", visual: { kind: "framing", region: reference.kind === "face-only" ? "face" : "body" }, text: "한 명만 화면에 나오도록 위치를 조정해 주세요.",
  }];
  const face = faceCues(match, mirror, sustainedEyes);
  if (!match.body) {
    if (!match.currentFace || match.faceDirection === "unavailable") return face;
    if (mode === "full-composition" && match.composition !== "matched") {
      const cues = compositionCues(match, mirror, faceCompositionDistance(match), true);
      const { left, top, right, bottom } = match.currentFace.composition.bounds;
      if (left <= 0 || right >= 1 || top <= 0 || bottom >= 1) return [{
        key: "face:frame-edge", actor: "system", priority: "blocking", visual: { kind: "framing", region: "face" },
        text: "얼굴이 화면 안에 들어오도록 맞춰 주세요.",
      }];
      if (!face.length) return cues;
      if (cues.some(cue => cue.key !== "composition:frame")) {
        const axis = face.filter(cue => cue.visual?.kind === "face-yaw" || cue.visual?.kind === "face-pitch" || cue.visual?.kind === "face-roll");
        const target = match.targetFace?.composition;
        const actual = match.currentFace.composition;
        return [...cues, ...axis.flatMap(cue => asRetryCandidates([cue], cues.filter(primary =>
          (cue.visual?.kind === "face-yaw" && primary.visual?.kind === "subject-move" &&
            !!target && Math.abs(target.width - actual.width) > matchPolicy.compositionX) ||
          (cue.visual?.kind === "face-pitch" && primary.visual?.kind === "camera-tilt" &&
            !!target && Math.abs(target.height - actual.height) > matchPolicy.compositionY))))];
      }
    }
    return face;
  }
  const pose = frame.pose;
  const visiblePose = poseInOutputFrame(pose);
  const orientation = compareOrientation(reference.pose, visiblePose, undefined, reference.scope);
  const head = reference.kind === "hybrid" || (reference.face && !match.settings.direction) ? "unavailable" : orientation.head;
  const bodyCues = buildGuidanceCandidates({
    pose, match: match.body, orientation: {
      ...orientation, head,
      headYaw: visiblePose && head === "not-matched" ? poseHeadYawCorrection(reference.pose, visiblePose, mirror) : undefined,
    }, mode, mirror, requireFraming, includeAlternatives: true,
  });
  const first = bodyCues[0];
  const genericFraming = first?.key === "composition:frame";
  const genericPose = mode === "full-composition" && match.composition === "not-matched" &&
    first?.priority === "pose" && bodyCues.every(cue => !cue.evidence);
  if (genericFraming || genericPose) return face.length ? face : bodyCues;
  if (first && !first.advisory) return face.length ? bodyCues.filter(cue => !cue.advisory) : bodyCues;
  if (face.length) return face;
  if (bodyCues.length && (!suppressAdvisory || mode === "full-composition" && match.composition === "not-matched")) return bodyCues;
  if (suppressAdvisory) return [];
  if (match.status !== "matched" || (match.settings.eyes && match.eyes !== "matched") ||
      !visiblePose?.worldLandmarks || reference.scope?.kind === "single-limb") return [];
  return depthCues(analyzeBody3D(reference.pose, visiblePose, reference.scope), orientation.torsoAxes);
}

/** Reused face inference must never contribute another progress observation. */
export function stampGuidanceObservations(
  candidates: readonly GuidanceAction[], frame: FrameAnalysis, faceOnly: boolean, now: number,
): GuidanceAction[] {
  return candidates.flatMap(cue => {
    const fromFace = cue.correctionGroup === "face-orientation" || (faceOnly && cue.priority === "composition") ||
      (cue.visual?.kind === "eyes" && cue.visual.state !== "unavailable");
    if (!cue.evidence && !fromFace) return [cue];
    const observedAt = fromFace ? frame.faceSampledAt : frame.poseSampledAt;
    if (observedAt === undefined) return [cue];
    const expiresAt = observedAt + (fromFace ? adaptiveCapturePolicy.faceMaxAgeMs : adaptiveCapturePolicy.maxSampleGapMs);
    return expiresAt > now ? [{ ...cue, observedAt, expiresAt }] : [];
  });
}

export function stableAdaptiveFrame(selection: ReferenceSelection, before: FrameAnalysis, after: FrameAnalysis, multiplier = 1): boolean {
  const { reference } = selection;
  if (before.multipleSubjects || after.multipleSubjects) return false;
  const faceOnly = reference.kind === "face-only";
  const poseOnly = selection.mode === "pose";
  const scope = reference.scope;
  const required = scope && poseOnly ? requiredPoseJoints(scope) : scope?.joints;
  if (!faceOnly && (!before.pose || !after.pose ||
      !isPoseStable(before.pose, after.pose, required, scope?.segments, poseOnly, multiplier))) return false;
  if (!faceComparisonSettings(selection).direction) return !faceOnly;
  const a = before.face;
  const b = after.face;
  if (!a || !b || a.frame.width !== b.frame.width || a.frame.height !== b.frame.height) return false;
  if (!faceAxes.every(axis => {
    if (!Number.isFinite(reference.face?.direction[axis])) return true;
    const original = a.direction[axis];
    const current = b.direction[axis];
    return original !== undefined && current !== undefined &&
      Math.abs(directionDelta(axis, original, current)) <= adaptiveCapturePolicy.maxDirectionChange[axis] * multiplier;
  })) return false;
  if (!faceOnly) return true;
  const { width, height } = a.frame;
  const size = Math.hypot(a.composition.width * width, a.composition.height * height);
  const x = selection.mode === "pose" ? ((b.eyeLine[0].x + b.eyeLine[1].x) - (a.eyeLine[0].x + a.eyeLine[1].x)) / 2 : 0;
  const y = selection.mode === "pose" ? ((b.eyeLine[0].y + b.eyeLine[1].y) - (a.eyeLine[0].y + a.eyeLine[1].y)) / 2 : 0;
  if (Math.hypot(x * width, y * height) > size * autoShootPolicy.maxCommonTravelRatio * multiplier) return false;
  const distance = (p: { x: number; y: number }, q: { x: number; y: number }) =>
    Math.hypot((q.x - p.x - x) * width, (q.y - p.y - y) * height);
  const limit = size * adaptiveCapturePolicy.centerTravelRatio * multiplier;
  return distance({ x: a.composition.centerX, y: a.composition.centerY },
    { x: b.composition.centerX, y: b.composition.centerY }) <= limit &&
    Math.abs(b.eyeSpan - a.eyeSpan) <= a.eyeSpan * adaptiveCapturePolicy.maxScaleChange * multiplier &&
    a.eyeLine.every((point, i) => distance(point, b.eyeLine[i]) <= limit) &&
    !!a.nose && !!b.nose && distance(a.nose, b.nose) <= limit;
}
