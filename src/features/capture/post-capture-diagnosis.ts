import type { MatchSnapshot } from "../../types/capture";
import type { MatchStatus } from "../../types/matching";
import { matchPolicy } from "../matching/match-policy";

const poseParts: Readonly<Record<string, string>> = {
  leftElbow: "왼쪽 팔꿈치", rightElbow: "오른쪽 팔꿈치",
  leftHip: "왼쪽 골반", rightHip: "오른쪽 골반",
  leftKnee: "왼쪽 무릎", rightKnee: "오른쪽 무릎",
  leftUpperArm: "왼쪽 위팔", rightUpperArm: "오른쪽 위팔",
  leftForearm: "왼쪽 아래팔", rightForearm: "오른쪽 아래팔",
  leftThigh: "왼쪽 허벅지", rightThigh: "오른쪽 허벅지",
  leftLowerLeg: "왼쪽 종아리", rightLowerLeg: "오른쪽 종아리",
};
const edges = { left: "왼쪽", right: "오른쪽", top: "위쪽", bottom: "아래쪽" };

type ErrorDetail = { ratio: number; tip: string };

function worst(errors: ErrorDetail[]) {
  return errors.reduce<ErrorDetail | undefined>(
    (largest, error) => !largest || error.ratio > largest.ratio ? error : largest,
    undefined,
  );
}

function poseDiagnosis(assessment: MatchSnapshot["pose"]) {
  if (assessment.status === "unavailable") return { label: "분석 불가" };
  if (assessment.result.matched) return { label: "일치" };
  const { jointErrors, segmentErrors } = assessment.result;
  const error = worst([
    ...Object.entries(jointErrors).map(([key, degrees]) => ({
      ratio: degrees / (key.endsWith("Hip") ? matchPolicy.hipDegrees : matchPolicy.jointDegrees),
      tip: `${poseParts[key] ?? "관절"} 각도를 레퍼런스에 맞춰 보세요.`,
    })),
    ...Object.entries(segmentErrors ?? {}).map(([key, degrees]) => ({
      ratio: degrees / matchPolicy.segmentDegrees,
      tip: `${poseParts[key] ?? "팔다리"} 방향을 레퍼런스에 맞춰 보세요.`,
    })),
  ]);
  const near = error && error.ratio <= matchPolicy.poseNearMatchMultiplier;
  return { label: near ? "대체로 일치" : "보정 필요", error };
}

function compositionDiagnosis(assessment: MatchSnapshot["composition"]) {
  if (assessment?.status !== "available") return { label: "분석 불가" };
  if (assessment.result.matched) return { label: "일치" };
  const errors = assessment.result.edgeErrors;
  const error = errors && worst((Object.keys(edges) as (keyof typeof edges)[]).map(edge => ({
    ratio: errors[edge] / (edge === "left" || edge === "right" ? matchPolicy.compositionX : matchPolicy.compositionY),
    tip: `인물의 ${edges[edge]} 경계를 목표 프레임에 맞춰 보세요.`,
  })));
  const near = error && error.ratio <= matchPolicy.compositionNearMatchMultiplier;
  return { label: near ? "대체로 일치" : "보정 필요", error };
}

export function diagnoseCapture(snapshot: MatchSnapshot) {
  const pose = poseDiagnosis(snapshot.pose);
  const composition = snapshot.mode === "full-composition" ? compositionDiagnosis(snapshot.composition) : undefined;
  const errors = [pose.error, composition?.error].filter(error => error !== undefined);
  const diagnostics = snapshot.diagnostics;
  const directionLabel = (status: MatchStatus) => status === "matched" ? "비슷함" :
    status === "not-matched" ? "차이 있음" : "분석 불가";
  return {
    pose: pose.label,
    composition: composition?.label,
    tip: worst(errors)?.tip ?? (diagnostics?.torso === "not-matched" ? "몸통 방향을 레퍼런스에 맞춰 보세요." :
      diagnostics?.head === "not-matched" ? "고개 방향을 레퍼런스에 맞춰 보세요." :
      diagnostics?.eyes === "closed" ? "눈 상태를 확인한 뒤 다시 찍어 보세요." :
      diagnostics?.sharpness === "soft" ? "카메라를 고정하고 초점을 맞춘 뒤 다시 찍어 보세요." : undefined),
    ...(diagnostics && {
      details: [
        { label: "몸통 방향", result: directionLabel(diagnostics.torso) },
        { label: "고개 방향", result: directionLabel(diagnostics.head) },
        { label: "팔다리의 3D 방향", result: directionLabel(diagnostics.bodyLocal3D) },
        { label: "눈 상태", result: diagnostics.eyes === "open" ? "눈을 뜬 것으로 보임" :
          diagnostics.eyes === "closed" ? "눈 감김 가능성" : "분석 불가" },
        { label: "선명도", result: diagnostics.sharpness === "clear" ? "선명함" :
          diagnostics.sharpness === "soft" ? "선명도 낮음" : "분석 불가" },
      ],
    }),
  };
}
