import type { CaptureMode } from "../../types/capture";
import type { PoseData } from "../../types/pose";
import type { ReferenceData } from "../../types/reference";
import { guideFrame, hasClippedHeadOrFeet, matchComposition, projectLandmarks, subjectComposition } from "../composition/composition-matcher";
import { assessmentStatus, bodyJointVisibility, inFrame, requiredMatchStatus, singleLimbLandmark, usableLandmark } from "../matching/match-policy";
import { readPoseComparison, poseAngles, requiredPoseJoints } from "../pose/pose-matcher";

export function evaluateLiveMatch(reference: ReferenceData, current: PoseData | undefined, mode: CaptureMode) {
  const scope = reference.scope;
  const single = scope?.kind === "single-limb";
  const targetPoints = projectLandmarks(reference.pose, "contain");
  const currentPoints = current ? projectLandmarks(current, "cover") : [];
  const required = scope && mode === "pose" ? requiredPoseJoints(scope) : scope?.joints;
  const reduced = !!(scope && required && required.length < scope.joints.length);
  const anchors = reduced ? scope?.anchors.filter(index => required?.includes(index)) : scope?.anchors;
  const clipped = required?.filter(index => currentPoints[index] && !inFrame(currentPoints[index])) ?? [];
  const unobserved = scope?.joints.filter(index => {
    const point = currentPoints[index];
    return !inFrame(point) || !(scope.strictJoints?.includes(index)
      ? singleLimbLandmark(point)
      : usableLandmark(point, bodyJointVisibility[index as keyof typeof bodyJointVisibility]));
  }) ?? [];
  const missing = unobserved.filter(index => required?.includes(index));
  const clippedHeadOrFeet = (!scope || scope.kind === "full") && hasClippedHeadOrFeet(currentPoints);
  const targetBounds = subjectComposition(targetPoints, anchors, single || reduced);
  const currentBounds = missing.length ? undefined : subjectComposition(currentPoints, anchors, single || reduced);
  const poseGuideTarget = scope?.kind === "full" ? subjectComposition(targetPoints, scope.joints) : targetBounds;
  const poseGuideCurrent = scope?.kind === "full" && !missing.length ? subjectComposition(currentPoints, scope.joints) : currentBounds;
  const comparison = current && readPoseComparison(reference.pose, current, scope, unobserved);
  const poseAssessment = comparison?.assessment ?? { status: "unavailable" as const };
  const chain = single ? poseAngles.find(([name]) => name === scope.angles[0]) : undefined;
  const limbSize = (points: typeof targetPoints) => {
    if (!chain) return undefined;
    const [, a, b, c] = chain;
    if (!points[a] || !points[b] || !points[c]) return undefined;
    const length = (from: number, to: number) => Math.hypot(
      (points[to].x - points[from].x) * 0.75, points[to].y - points[from].y,
    );
    return length(a, b) + length(b, c);
  };
  const targetSize = limbSize(targetPoints);
  const currentSize = limbSize(currentPoints);
  const compositionAssessment = matchComposition(targetBounds, clippedHeadOrFeet ? undefined : currentBounds,
    targetSize !== undefined && currentSize !== undefined ? targetSize - currentSize : undefined);
  const pose = assessmentStatus(poseAssessment);
  const composition = assessmentStatus(compositionAssessment);
  const status = requiredMatchStatus(mode, pose, composition);

  // In pose mode the target follows the subject's position and scale in the preview.
  const guideSpan = (bounds: NonNullable<typeof poseGuideTarget>) =>
    reduced ? Math.hypot(bounds.width * guideFrame.width / guideFrame.height, bounds.height) : bounds.height;
  const points = mode === "pose" && poseGuideCurrent && poseGuideTarget
    ? targetPoints.map(point => {
        if (!point) return point;
        const scale = (currentSize ?? guideSpan(poseGuideCurrent)) / (targetSize ?? guideSpan(poseGuideTarget));
        return {
          ...point,
          x: poseGuideCurrent.centerX + (point.x - poseGuideTarget.centerX) * scale,
          y: poseGuideCurrent.centerY + (point.y - poseGuideTarget.centerY) * scale,
        };
      })
    : targetPoints;

  return {
    targetPoints, currentPoints,
    pose, composition, poseAssessment, poseParts: comparison?.parts, compositionAssessment, points, targetBounds, currentBounds, clippedHeadOrFeet,
    status, scope, missing, clipped,
    autoShootMatch: status === "matched" && (!!scope || !!currentBounds) && !clippedHeadOrFeet,
  };
}
