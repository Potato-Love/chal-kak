import type { Landmark, PoseData } from "../../types/pose";
import type { ReferenceData } from "../../types/reference";
import { bodyJointVisibility, usableLandmark } from "../matching/match-policy";

const requiredJoints = Object.entries(bodyJointVisibility).map(([index, minVisibility]) =>
  [Number(index), minVisibility] as const);
const segments = [[11, 13], [13, 15], [12, 14], [14, 16], [23, 25], [25, 27], [24, 26], [26, 28]];

const messages = {
  invalidImage: "사진 크기를 확인할 수 없습니다.",
  noPerson: "사진에서 인물을 찾지 못했습니다.",
  multiplePeople: "한 명만 나온 사진을 선택해 주세요.",
  cropped: "팔이나 다리 일부가 사진 밖으로 잘려 있습니다.",
  lowConfidence: "팔과 다리가 선명하게 보이는 사진을 선택해 주세요.",
  tooSmall: "인물이 더 크게 나온 사진을 선택해 주세요.",
  invalidGeometry: "자세를 안정적으로 확인할 수 없습니다.",
};

type Failure = keyof typeof messages;

type ValidationResult =
  | { ok: true; reference: ReferenceData }
  | { ok: false; reason: Failure; message: string };

function reject(reason: Failure): ValidationResult {
  return { ok: false, reason, message: messages[reason] };
}

function hasPosition(joint: Landmark | undefined): joint is Landmark {
  return !!joint && Number.isFinite(joint.x) && Number.isFinite(joint.y);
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
  if (poses.length === 0) return reject("noPerson");
  if (poses.length > 1) return reject("multiplePeople");

  const landmarks = poses[0];
  const required = requiredJoints.map(([index, minVisibility]) => ({
    joint: landmarks[index],
    minVisibility,
  }));
  if (required.some(({ joint }) => hasPosition(joint) &&
    (joint.x < 0.01 || joint.x > 0.99 || joint.y < 0.01 || joint.y > 0.99))) {
    return reject("cropped");
  }
  if (required.some(({ joint, minVisibility }) => !usableLandmark(joint, minVisibility))) {
    return reject("lowConfidence");
  }

  const visible = landmarks.filter(joint => hasPosition(joint) && (joint.visibility ?? 1) >= 0.25);
  const xs = visible.map(joint => joint.x);
  const ys = visible.map(joint => joint.y);
  const bounds = {
    left: Math.max(0, Math.min(...xs)),
    top: Math.max(0, Math.min(...ys)),
    right: Math.min(1, Math.max(...xs)),
    bottom: Math.min(1, Math.max(...ys)),
  };
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;
  if (width < 0.12 || height < 0.32) return reject("tooSmall");
  if (segments.some(([start, end]) =>
    Math.hypot(landmarks[end].x - landmarks[start].x, landmarks[end].y - landmarks[start].y) < 0.005)) {
    return reject("invalidGeometry");
  }

  const world = worldPoses?.[0];
  const worldLandmarks = world?.length === landmarks.length &&
    requiredJoints.every(([index]) => hasPosition(world[index]) && Number.isFinite(world[index].z))
    ? world
    : undefined;
  return {
    ok: true,
    reference: {
      id,
      analysisVersion,
      pose: { frame, landmarks, worldLandmarks },
      composition: {
        bounds,
        width,
        height,
        centerX: (bounds.left + bounds.right) / 2,
        centerY: (bounds.top + bounds.bottom) / 2,
        margins: { left: bounds.left, top: bounds.top, right: 1 - bounds.right, bottom: 1 - bounds.bottom },
      },
    },
  };
}
