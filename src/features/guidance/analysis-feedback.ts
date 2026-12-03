import type { PoseData } from "../../types/pose";
import { projectLandmarks } from "../composition/composition-matcher";
import { usableBodyJoint } from "../matching/match-policy";
import type { evaluateLiveMatch } from "./live-match";

const jointNames = {
  11: "왼쪽 어깨", 12: "오른쪽 어깨",
  13: "왼쪽 팔꿈치", 14: "오른쪽 팔꿈치",
  15: "왼쪽 손목", 16: "오른쪽 손목",
  23: "왼쪽 골반", 24: "오른쪽 골반",
  25: "왼쪽 무릎", 26: "오른쪽 무릎",
  27: "왼쪽 발목", 28: "오른쪽 발목",
} as const;
const joints = Object.keys(jointNames).map(Number) as (keyof typeof jointNames)[];

function describeJoints(indices: (keyof typeof jointNames)[]) {
  const examples = indices.slice(0, 2).map(index => jointNames[index]).join(", ");
  return indices.length > 2 ? `${examples} 외 ${indices.length - 2}곳` : examples;
}

export function getAnalysisFeedback(
  current: PoseData | undefined,
  match: ReturnType<typeof evaluateLiveMatch>,
  requireFraming: boolean,
) {
  if (match.scope && match.scope.kind !== "full") {
    if (!current) return "인물을 찾지 못했습니다. 레퍼런스에서 보이는 부위를 화면에 넣어 주세요.";
    if (match.clipped.length) return `${describeJoints(match.clipped as (keyof typeof jointNames)[])} 부위를 화면에 넣어 주세요.`;
    if (match.missing.length) return `${describeJoints(match.missing as (keyof typeof jointNames)[])} 부위가 잘 보이지 않습니다. 가림이나 조명을 확인해 주세요.`;
    if (requireFraming && !match.currentBounds) return "비교할 부위가 화면에 잘 보이도록 위치를 조정해 주세요.";
    if (match.pose === "unavailable") return "관절 각도를 확인할 수 없습니다. 자세를 조금 바꿔 주세요.";
    return;
  }
  if (!current) return "인물을 찾지 못했습니다. 카메라에 전신이 보이게 서 주세요.";
  const missingFraming = requireFraming && (!match.currentBounds || match.clippedHeadOrFeet);
  if (match.pose !== "unavailable" && !missingFraming) {
    if (requireFraming && !match.targetBounds) return "레퍼런스의 구도를 읽기 어렵습니다. 다른 레퍼런스를 선택해 주세요.";
    return;
  }

  const projected = projectLandmarks(current, "cover");
  const clipped = joints.filter(index => {
    if (!usableBodyJoint(current.landmarks, index)) return false;
    const point = projected[index];
    return point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1;
  });
  if (clipped.length) {
    return `${describeJoints(clipped)} 부위가 화면 밖에 있습니다. 조금 물러나 전신을 화면에 넣어 주세요.`;
  }
  if (requireFraming && match.clippedHeadOrFeet) {
    return "머리나 발이 화면 밖에 있습니다. 머리부터 발끝까지 화면에 넣어 주세요.";
  }

  const missing = joints.filter(index => !usableBodyJoint(current.landmarks, index));
  if (missing.length) {
    return `${describeJoints(missing)} 부위가 잘 보이지 않습니다. 가림이나 조명을 확인해 주세요.`;
  }

  if (missingFraming) return "전신 구도를 확인하기 어렵습니다. 화면 가운데에 전신이 보이도록 서 주세요.";
  return "관절 각도를 계산하기 어렵습니다. 팔다리가 겹치지 않도록 자세를 조금 바꿔 주세요.";
}
