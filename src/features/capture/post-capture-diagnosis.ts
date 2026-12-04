import type { MatchSnapshot } from "../../types/capture";
import type { MatchStatus } from "../../types/matching";
import { jointAngleTolerance, matchPolicy } from "../matching/match-policy";
import { posePartLabels } from "../pose/pose-part-labels";

const edges = { left: "왼쪽", right: "오른쪽", top: "위쪽", bottom: "아래쪽" };
const mirroredEdges = { left: "right", right: "left", top: "top", bottom: "bottom" } as const;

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
      ratio: degrees / jointAngleTolerance(key),
      tip: `${posePartLabels[key] ?? "관절"} 각도를 레퍼런스에 맞춰 보세요.`,
    })),
    ...Object.entries(segmentErrors ?? {}).map(([key, degrees]) => ({
      ratio: degrees / matchPolicy.segmentDegrees,
      tip: `${posePartLabels[key] ?? "팔다리"} 방향을 레퍼런스에 맞춰 보세요.`,
    })),
  ]);
  const near = error && error.ratio <= matchPolicy.poseNearMatchMultiplier;
  return { label: near ? "대체로 일치" : "보정 필요", error };
}

function compositionDiagnosis(assessment: MatchSnapshot["composition"], mirrored: boolean, faceOnly = false) {
  if (assessment?.status !== "available") return { label: "분석 불가" };
  if (assessment.result.matched) return { label: "일치" };
  const errors = assessment.result.edgeErrors;
  const edgeDetails = errors ? (Object.keys(edges) as (keyof typeof edges)[]).map(edge => ({
    ratio: errors[edge] / (edge === "left" || edge === "right" ? matchPolicy.compositionX : matchPolicy.compositionY),
    tip: `${faceOnly ? "얼굴의" : "인물의"} ${edges[mirrored ? mirroredEdges[edge] : edge]} 경계를 목표 프레임에 맞춰 보세요.`,
  })) : [];
  const size = assessment.result.limbSizeDelta;
  if (size !== undefined) edgeDetails.push({
    ratio: Math.abs(size) / matchPolicy.compositionY,
    tip: size > 0 ? "비교할 부위가 더 크게 보이도록 가까이 가 보세요." : "비교할 부위가 더 작게 보이도록 조금 물러나 보세요.",
  });
  const error = worst(edgeDetails);
  const near = error && error.ratio <= matchPolicy.compositionNearMatchMultiplier;
  return { label: near ? "대체로 일치" : "보정 필요", error };
}

export function diagnoseCapture(snapshot: MatchSnapshot) {
  const faceOnly = snapshot.face?.kind === "face-only";
  const pose = poseDiagnosis(snapshot.pose);
  const composition = snapshot.mode === "full-composition"
    ? compositionDiagnosis(snapshot.composition, snapshot.mirrored ?? false, faceOnly)
    : undefined;
  const errors = [pose.error, composition?.error].filter(error => error !== undefined);
  const diagnostics = snapshot.diagnostics;
  const directionLabel = (status: MatchStatus) => status === "matched" ? "비슷함" :
    status === "not-matched" ? "차이 있음" : "분석 불가";
  return {
    pose: pose.label,
    composition: composition?.label,
    tip: snapshot.missingJoints?.length ? "레퍼런스에서 비교할 부위가 모두 잘 보이도록 촬영해 보세요." : worst(errors)?.tip ?? (diagnostics?.torso === "not-matched" ? "몸통 방향을 레퍼런스에 맞춰 보세요." :
      !snapshot.face && diagnostics?.head === "not-matched" ? "고개 방향을 레퍼런스에 맞춰 보세요." :
      !snapshot.face && diagnostics?.eyes === "closed" ? "눈 상태를 확인한 뒤 다시 찍어 보세요." :
      diagnostics?.sharpness === "soft" ? "카메라를 고정하고 초점을 맞춘 뒤 다시 찍어 보세요." : undefined),
    ...((diagnostics || snapshot.scope) && {
      details: [
        ...(snapshot.scope && snapshot.scope.kind !== "full" ? [{ label: "비교 범위", result: "레퍼런스에 보이는 부위만 비교 · 그 외 제외" }] : []),
        ...(snapshot.missingJoints?.length ? [{ label: "촬영 시 누락된 관절", result: `${snapshot.missingJoints.length}곳 · 분석 불가` }] : []),
        ...(diagnostics ? [
        ...(!faceOnly ? [
          { label: "몸통 방향", result: directionLabel(diagnostics.torso) },
          ...(!snapshot.face ? [{ label: "고개 방향", result: directionLabel(diagnostics.head) }] : []),
          { label: "팔다리의 3D 방향", result: directionLabel(diagnostics.bodyLocal3D) },
        ] : []),
        ...(!snapshot.face ? [{ label: "눈 상태", result: diagnostics.eyes === "open" ? "눈을 뜬 것으로 보임" :
          diagnostics.eyes === "closed" ? "눈 감김 가능성" : "분석 불가" }] : []),
        { label: "선명도", result: diagnostics.sharpness === "clear" ? "선명함" :
          diagnostics.sharpness === "soft" ? "선명도 낮음" : "분석 불가" },
        ] : []),
      ],
    }),
  };
}
