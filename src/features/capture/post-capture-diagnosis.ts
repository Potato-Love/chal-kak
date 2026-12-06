import type { MatchSnapshot } from "../../types/capture";
import { torsoAxes, type CaptureDiagnostics, type SpatialCoverage } from "../../types/capture-diagnostics";
import { faceAxes } from "../../types/face";
import { faceCues } from "../guidance/adaptive-match";
import { compositionCues, poseCues, torsoCues } from "../guidance/guidance-engine";
import type { MatchStatus } from "../../types/matching";
import { isAdvisoryJointAngle, jointAngleTolerance, matchPolicy, segmentAngleTolerance } from "../matching/match-policy";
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

function poseDiagnosis(assessment: MatchSnapshot["pose"], mirror: boolean, scope?: MatchSnapshot["scope"]) {
  if (assessment.status === "unavailable") return { label: "분석 불가" };
  if (assessment.result.matched) return { label: "일치" };
  const { jointErrors, segmentErrors } = assessment.result;
  const error = worst([
    ...Object.entries(jointErrors).filter(([key]) => !isAdvisoryJointAngle(key)).map(([key, degrees]) => ({
      ratio: degrees / jointAngleTolerance(key),
      tip: `${posePartLabels[key] ?? "관절"} 각도를 레퍼런스에 맞춰 보세요.`,
    })),
    ...Object.entries(segmentErrors ?? {}).map(([key, degrees]) => ({
      ratio: degrees / segmentAngleTolerance(key, scope?.kind),
      tip: `${posePartLabels[key] ?? "팔다리"} 방향을 레퍼런스에 맞춰 보세요.`,
    })),
  ]);
  const near = error && error.ratio <= matchPolicy.poseNearMatchMultiplier;
  const cue = assessment.result.measurements ? poseCues({ poseAssessment: assessment, scope }, mirror).find(action => !action.advisory) : undefined;
  const correction = cue?.score ? { ratio: cue.score, tip: cue.text } : error;
  return { label: near ? "대체로 일치" : "보정 필요", error: correction };
}

function compositionDiagnosis(assessment: MatchSnapshot["composition"], mirrored: boolean, faceOnly: boolean, framing?: MatchSnapshot["framing"]) {
  if (assessment?.status !== "available") return { label: "분석 불가" };
  if (assessment.result.matched) return { label: "일치" };
  const errors = assessment.result.edgeErrors;
  const edgeDetails = errors ? (Object.keys(edges) as (keyof typeof edges)[]).map(edge => ({
    ratio: errors[edge] / (edge === "left" || edge === "right" ? matchPolicy.compositionX : matchPolicy.compositionY),
    tip: `${faceOnly ? "얼굴의" : "인물의"} ${edges[mirrored ? mirroredEdges[edge] : edge]} 경계를 목표 프레임에 맞춰 보세요.`,
  })) : [];
  const size = assessment.result.limbSizeDelta;
  if (size !== undefined) edgeDetails.push({
    ratio: Math.abs(size) / matchPolicy.compositionLimbSize,
    tip: "비교할 부위의 크기를 목표 프레임에 맞춰 보세요.",
  });
  const error = worst(edgeDetails);
  const near = error && error.ratio <= matchPolicy.compositionNearMatchMultiplier;
  const cue = framing && compositionCues({ targetBounds: framing.targetBounds, currentBounds: framing.currentBounds, composition: "not-matched" }, mirrored, framing.sizeDelta, faceOnly)[0];
  return { label: near ? "대체로 일치" : "보정 필요", error: cue?.score ? { ratio: cue.score, tip: cue.text } : error };
}

const directionLabel = (status: MatchStatus | "excluded") => status === "matched" ? "일치" :
  status === "not-matched" ? "차이 있음" : status === "excluded" ? "비교 대상 아님" : "분석 불가";

function spatialDiagnosis(diagnostics: CaptureDiagnostics) {
  const { spatial, bodyLocal3D } = diagnostics;
  const largest = spatial?.largestDifference;
  const difference = largest && largest.ratio > 1 && posePartLabels[largest.part];
  const coverage = spatial?.coverage;
  const differenceDetails = difference ? [{ label: "3D 참고 차이", result: difference }] : [];
  if (!coverage) return [{ label: "신체 3D 참고", result: directionLabel(bodyLocal3D) }, ...differenceDetails];

  const metrics = [coverage.joints, coverage.segments, coverage.cameraDepth];
  const total = metrics.reduce((count, metric) => count + metric.targetCount, 0);
  const compared = metrics.reduce((count, metric) => count + metric.comparedCount, 0);
  const partial = compared > 0 && compared < total;
  const summary = spatial.status === "not-matched" ? (partial ? "차이 있음 · 일부 부위 비교" : "차이 있음") :
    !total ? "비교 대상 아님" : !compared ? "분석 불가" : partial ? "일부 부위 비교" :
      spatial.status === "matched" ? "일치" : "비교 가능";
  const comparisonCount = ({ comparedCount, targetCount }: SpatialCoverage) => `${comparedCount}/${targetCount} 항목 비교`;
  const angleDetails = (metric: typeof coverage.joints) =>
    `${comparisonCount(metric)} · 일치 ${metric.matchedCount} · 차이 ${metric.mismatchedCount}`;
  const depthPart = coverage.cameraDepth.largestDifference;
  const depthEndpointLabels: Record<string, string> = {
    leftWrist: "왼쪽 손목", rightWrist: "오른쪽 손목", leftAnkle: "왼쪽 발목", rightAnkle: "오른쪽 발목",
  };
  const depthLabel = depthPart?.error && (posePartLabels[depthPart.part] ?? depthEndpointLabels[depthPart.part]);
  return [
    { label: "신체 3D 각도 참고", result: summary },
    ...(coverage.joints.targetCount ? [{ label: "3D 관절각", result: angleDetails(coverage.joints) }] : []),
    ...(coverage.segments.targetCount ? [{ label: "3D 세그먼트 방향", result: angleDetails(coverage.segments) }] : []),
    ...(coverage.cameraDepth.targetCount ? [{ label: "3D 상대 깊이", result: depthLabel
      ? `${comparisonCount(coverage.cameraDepth)} · 편차가 가장 큰 부위 ${depthLabel}` : comparisonCount(coverage.cameraDepth) }] : []),
    ...differenceDetails,
  ];
}

export function diagnoseCapture(snapshot: MatchSnapshot) {
  const faceOnly = snapshot.face?.kind === "face-only";
  const mirrored = snapshot.mirrored ?? false;
  const pose = poseDiagnosis(snapshot.pose, mirrored, snapshot.scope);
  const hipDetails = snapshot.pose.status === "available"
    ? Object.entries(snapshot.pose.result.jointErrors).flatMap(([key, degrees]) =>
        isAdvisoryJointAngle(key) && degrees >= matchPolicy.hipAdvisoryDegrees
          ? [{ label: `${posePartLabels[key]} 각도 참고`, result: `${Math.round(degrees)}° 차이` }] : [])
    : [];
  const composition = snapshot.mode === "full-composition"
    ? compositionDiagnosis(snapshot.composition, mirrored, faceOnly, snapshot.framing)
    : undefined;
  const { face, diagnostics } = snapshot;
  const faceCue = face && faceCues({ faceDirection: face.direction, eyes: face.eyes, targetEyes: face.targetEyes, axes: face.axes }, mirrored, true)[0];
  const errors = [faceOnly ? undefined : pose.error, composition?.error,
    faceCue && faceCue.priority !== "blocking" ? { tip: faceCue.text, ratio: faceCue.score ?? 1 } : undefined,
  ].filter(error => error !== undefined);
  const torsoCue = torsoCues(diagnostics?.torsoAxes, mirrored)[0];
  const spatial = diagnostics?.spatial?.largestDifference;
  const incomplete = snapshot.missingJoints?.length || (!faceOnly && snapshot.pose.status === "unavailable");
  const coreTip = incomplete ? "레퍼런스에서 비교할 부위가 모두 잘 보이도록 촬영해 보세요." :
    faceCue?.priority === "blocking" ? faceCue.text : worst(errors)?.tip;
  const qualityTip = diagnostics?.sharpness === "soft" ? "카메라를 고정하고 초점을 맞춘 뒤 다시 찍어 보세요." : undefined;
  const legacyTip = !diagnostics?.torsoAxes && diagnostics?.torso === "not-matched" ? "몸통 방향을 레퍼런스에 맞춰 보세요." :
    !face && diagnostics?.head === "not-matched" ? "고개 방향을 레퍼런스에 맞춰 보세요." :
    !face && diagnostics?.eyes === "closed" ? "눈 상태를 확인한 뒤 다시 찍어 보세요." : undefined;
  const torsoLabels = { yaw: "몸통 회전", lean: "상체 기울기", shoulderTilt: "어깨 기울기" };
  const faceLabels = { yawProxy: "고개 좌우 회전", pitchProxy: "고개 위아래 방향", rollDegrees: "고개 기울기" };
  return {
    pose: faceOnly ? "비교 대상 아님" : pose.label,
    composition: composition?.label,
    tip: coreTip ?? legacyTip ?? qualityTip ?? torsoCue?.text ??
      (spatial && spatial.ratio > 1 && posePartLabels[spatial.part]
        ? `${posePartLabels[spatial.part]} 자세를 레퍼런스와 함께 확인해 보세요.` : undefined),
    ...((diagnostics || snapshot.scope || hipDetails.length > 0) && {
      details: [
        ...hipDetails,
        ...(snapshot.scope && snapshot.scope.kind !== "full" ? [{ label: "비교 범위", result: "레퍼런스에 보이는 부위만 비교 · 그 외 제외" }] : []),
        ...(snapshot.missingJoints?.length ? [{ label: "촬영 시 누락된 관절", result: `${snapshot.missingJoints.length}곳 · 분석 불가` }] : []),
        ...(diagnostics ? [
        ...(!faceOnly ? [
          ...(diagnostics.torsoAxes ? torsoAxes.map(axis => ({
            label: torsoLabels[axis], result: directionLabel(diagnostics.torsoAxes![axis].status),
          })) : [{ label: "몸통 방향", result: directionLabel(diagnostics.torso) }]),
          ...(!snapshot.face ? [{ label: "고개 방향", result: directionLabel(diagnostics.head) }] : []),
          ...spatialDiagnosis(diagnostics),
        ] : []),
        ...(face?.settings.direction ? faceAxes.map(axis => ({
          label: faceLabels[axis], result: directionLabel(face.axes[axis]?.status ?? "excluded"),
        })) : []),
        ...(!snapshot.face ? [{ label: "눈 상태", result: diagnostics.eyes === "open" ? "눈을 뜬 것으로 보임" :
          diagnostics.eyes === "closed" ? "눈 감김 가능성" : "분석 불가" }] : []),
        { label: "선명도", result: diagnostics.sharpness === "clear" ? "선명함" :
          diagnostics.sharpness === "soft" ? "선명도 낮음" : "분석 불가" },
        ] : []),
      ],
    }),
  };
}
