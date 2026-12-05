import type { Body3DDiagnostics, DirectionAssessment } from "../../types/capture-diagnostics";
import { depthGuidePolicy } from "../matching/match-policy";
import type { GuidanceAction } from "./guidance-engine";

const depthTargets = [
  ["leftElbow", [11, 13], "왼쪽 팔꿈치를", "leftUpperArm", "leftElbow"],
  ["rightElbow", [12, 14], "오른쪽 팔꿈치를", "rightUpperArm", "rightElbow"],
  ["leftWrist", [13, 15], "왼손을", "leftForearm", "leftElbow"],
  ["rightWrist", [14, 16], "오른손을", "rightForearm", "rightElbow"],
  ["leftKnee", [23, 25], "왼쪽 무릎을", "leftThigh", "leftHip"],
  ["rightKnee", [24, 26], "오른쪽 무릎을", "rightThigh", "rightHip"],
  ["leftAnkle", [25, 27], "왼쪽 발목을", "leftLowerLeg", "leftKnee"],
  ["rightAnkle", [26, 28], "오른쪽 발목을", "rightLowerLeg", "rightKnee"],
] as const;

export function depthCues(spatial: Body3DDiagnostics, torso: DirectionAssessment["torsoAxes"]): GuidanceAction[] {
  const yaw = torso?.yaw.error;
  if (yaw === undefined || Math.abs(yaw) > depthGuidePolicy.maxYawDeltaDegrees ||
      torso?.lean.status !== "matched" || torso.shoulderTilt.status === "not-matched") return [];

  return depthTargets.flatMap<GuidanceAction>(([part, joints, label, segment, joint]) => {
    const depth = spatial.cameraDepth[part];
    const segmentResult = spatial.segments[segment];
    const corroborated = [segmentResult, spatial.joints[joint]].some(result =>
      result?.status === "not-matched" && (result.confidence ?? 0) >= depthGuidePolicy.minConfidence);
    // The same local limb must support the Z discrepancy with independently reliable geometry.
    if (!depth || !segmentResult || !corroborated ||
        (depth.confidence ?? 0) < depthGuidePolicy.minConfidence || Math.abs(depth.error) < depthGuidePolicy.minDepthDelta ||
        depth.segmentError === undefined || Math.abs(depth.segmentError) < depthGuidePolicy.minSegmentDelta ||
        Math.sign(depth.error) !== Math.sign(depth.segmentError)) return [];

    const toward = depth.error < 0;
    const direction = toward ? "toward" : "away";
    const score = Math.abs(depth.error) / depthGuidePolicy.minDepthDelta;
    const camera = segmentResult.cameraDirections;
    const directionAgrees = camera && segmentResult.status === "not-matched" &&
      (segmentResult.confidence ?? 0) >= depthGuidePolicy.minConfidence &&
      Math.sign(camera.target.z - camera.current.z) === Math.sign(depth.segmentError);
    return [{
      key: `depth:${part}:${direction}`, oppositeKey: `depth:${part}:${toward ? "away" : "toward"}`,
      actor: "subject", priority: "direction", advisory: true, score, part,
      text: toward ? `${label} 카메라 쪽으로 조금 움직여 주세요.` : `${label} 카메라에서 조금 멀어지게 해 주세요.`,
      visual: {
        kind: "depth", joint: joints[1], direction,
        ...(directionAgrees ? { joints, targetDirection: camera.target, currentDirection: camera.current } : {}),
      },
      evidence: {
        space: "camera-3d", unit: "torso-length", target: depth.target, current: depth.current,
        normalizedError: score, confidence: depth.confidence,
      },
    }];
  }).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
}
