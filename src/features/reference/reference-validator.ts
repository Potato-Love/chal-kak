import type { Landmark, PoseData } from "../../types/pose";
import type { ReferenceData, ReferenceScope } from "../../types/reference";
import { hasClippedHeadOrFeet, subjectComposition } from "../composition/composition-matcher";
import { bodyJointVisibility, inFrame, referenceCoveragePolicy, singleLimbLandmark, usableLandmark, validProjectedSegment } from "../matching/match-policy";
import { poseAngles, poseSegments } from "../pose/pose-matcher";

const messages = {
  invalidImage: "사진 크기를 확인할 수 없습니다.",
  noPerson: "사진에서 인물을 찾지 못했습니다.",
  multiplePeople: "한 명만 나온 사진을 선택해 주세요.",
  lowConfidence: "관절 세 곳이 이어져 자세를 비교할 수 있는 사진을 선택해 주세요.",
  tooSmall: "비교할 신체 부위가 더 크게 나온 사진을 선택해 주세요.",
  invalidGeometry: "자세를 안정적으로 확인할 수 없습니다.",
};

type Failure = keyof typeof messages;
type ValidationResult = { ok: true; reference: ReferenceData } | { ok: false; reason: Failure; message: string };

function reject(reason: Failure): ValidationResult {
  return { ok: false, reason, message: messages[reason] };
}

export function validateReference(
  id: string,
  analysisVersion: string,
  frame: PoseData["frame"],
  poses: readonly (readonly Landmark[])[],
  worldPoses?: readonly (readonly Landmark[])[],
): ValidationResult {
  if (!Number.isFinite(frame.width) || !Number.isFinite(frame.height) || frame.width < 32 || frame.height < 32) {
    return reject("invalidImage");
  }
  if (!poses.length) return reject("noPerson");
  if (poses.length > 1) return reject("multiplePeople");

  const landmarks = poses[0];
  const policy = referenceCoveragePolicy;
  const eligible = (index: keyof typeof bodyJointVisibility) =>
    inFrame(landmarks[index], policy.inset) && usableLandmark(landmarks[index], bodyJointVisibility[index]);
  const shortSide = Math.min(frame.width, frame.height);
  const lengthRatio = (a: number, b: number) => Math.hypot(
    (landmarks[a].x - landmarks[b].x) * frame.width,
    (landmarks[a].y - landmarks[b].y) * frame.height,
  ) / shortSide;
  const validEdge = (a: keyof typeof bodyJointVisibility, b: keyof typeof bodyJointVisibility) =>
    eligible(a) && eligible(b) && validProjectedSegment(lengthRatio(a, b) * shortSide, shortSide);

  const angles = poseAngles.filter(([, a, b, c]) => validEdge(a, b) && validEdge(b, c));
  const segments = poseSegments.filter(([, a, b]) => validEdge(a, b));
  if (!angles.length) return reject("lowConfidence");

  const joints = [...new Set<number>([
    ...angles.flatMap(([, a, b, c]) => [a, b, c]),
    ...segments.flatMap(([, a, b]) => [a, b]),
  ])].sort((a, b) => a - b);
  const full = angles.length === poseAngles.length && segments.length === poseSegments.length && !hasClippedHeadOrFeet(landmarks);
  const singleLimb = joints.length === 3;
  const soleAngle = angles.length === 1 ? angles[0] : undefined;
  const strictJoints = soleAngle && !soleAngle[0].endsWith("Hip") ? soleAngle.slice(1) as readonly number[] : undefined;
  if (singleLimb && !strictJoints) return reject("lowConfidence");
  if (strictJoints) {
    const [a, b, c] = strictJoints;
    if (!strictJoints.every(index => singleLimbLandmark(landmarks[index]))) {
      return reject("lowConfidence");
    }
    const first = lengthRatio(a, b);
    const second = lengthRatio(b, c);
    if (Math.min(first, second) < policy.singleLimbSegmentRatio || first + second < policy.singleLimbTotalRatio) {
      return reject("tooSmall");
    }
  }

  const kind = full ? "full" : singleLimb ? "single-limb" : "partial";
  const anchors = [...joints];
  if (full) {
    const extend = (candidates: number[], boundary: number, before: (a: number, b: number) => boolean) => {
      let best: number | undefined;
      for (const index of candidates) {
        const point = landmarks[index];
        if (inFrame(point) && usableLandmark(point, 0.5) && before(point.y, boundary)) {
          best = index;
          boundary = point.y;
        }
      }
      if (best !== undefined) anchors.push(best);
    };
    extend([0, 2, 5, 7, 8], Math.min(landmarks[11].y, landmarks[12].y), (a, b) => a < b);
    extend([29, 30, 31, 32], Math.max(landmarks[27].y, landmarks[28].y), (a, b) => a > b);
  }
  const scope: ReferenceScope = {
    kind, joints, anchors, strictJoints,
    angles: angles.map(([name]) => name),
    segments: segments.map(([name]) => name),
  };
  const composition = subjectComposition(landmarks, scope.anchors, singleLimb);
  if (!composition) return reject("invalidGeometry");
  const fullBounds = full ? subjectComposition(landmarks) : undefined;
  if (full ? !fullBounds || fullBounds.width < 0.12 || fullBounds.height < 0.32 :
      !singleLimb && Math.hypot(composition.width * frame.width, composition.height * frame.height) <
        shortSide * policy.minPartialSpanRatio) return reject("tooSmall");

  return {
    ok: true,
    reference: { id, analysisVersion, scope, pose: { frame, landmarks, worldLandmarks: worldPoses?.[0] }, composition },
  };
}
