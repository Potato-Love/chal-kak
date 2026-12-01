import type { CaptureMode } from "../../types/capture";
import type { PoseData } from "../../types/pose";
import type { ReferenceData } from "../../types/reference";
import { hasClippedHeadOrFeet, matchComposition, projectLandmarks, subjectComposition } from "../composition/composition-matcher";
import { assessmentStatus, requiredMatchStatus } from "../matching/match-policy";
import { matchPose } from "../pose/pose-matcher";

export function evaluateLiveMatch(reference: ReferenceData, current: PoseData | undefined, mode: CaptureMode) {
  const targetPoints = projectLandmarks(reference.pose, "contain");
  const targetBounds = subjectComposition(targetPoints);
  const currentPoints = current ? projectLandmarks(current, "cover") : [];
  const clippedHeadOrFeet = hasClippedHeadOrFeet(currentPoints);
  const currentBounds = subjectComposition(currentPoints);
  const poseAssessment = current ? matchPose(reference.pose, current) : { status: "unavailable" as const };
  const compositionAssessment = matchComposition(targetBounds, clippedHeadOrFeet ? undefined : currentBounds);
  const pose = assessmentStatus(poseAssessment);
  const composition = assessmentStatus(compositionAssessment);
  const status = requiredMatchStatus(mode, pose, composition);

  // In pose mode the target follows the subject's position and scale in the preview.
  const points = mode === "pose" && currentBounds && targetBounds
    ? targetPoints.map(point => {
        if (!point) return point;
        const scale = currentBounds.height / targetBounds.height;
        return {
          ...point,
          x: currentBounds.centerX + (point.x - targetBounds.centerX) * scale,
          y: currentBounds.centerY + (point.y - targetBounds.centerY) * scale,
        };
      })
    : targetPoints;

  return {
    pose, composition, poseAssessment, compositionAssessment, points, targetBounds, currentBounds, clippedHeadOrFeet,
    status,
    autoShootMatch: status === "matched" && !!currentBounds && !clippedHeadOrFeet,
  };
}
