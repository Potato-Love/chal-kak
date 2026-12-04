import type { FaceSample } from "../../types/face";
import { faceAxes } from "../../types/face";
import type { Landmark, PoseData } from "../../types/pose";
import type { ReferenceData } from "../../types/reference";
import { faceBodyAssociation } from "../orientation/face-analysis";
import { validateReference } from "./reference-validator";

export interface FaceDetection {
  readonly count: number;
  readonly sample?: FaceSample;
}

/** Shared browser / publication decision. Pose inference must have completed. */
export function validateAdaptiveReference(
  id: string,
  version: string,
  frame: PoseData["frame"],
  poses: readonly (readonly Landmark[])[],
  worldPoses: readonly (readonly Landmark[])[] | undefined,
  faces: FaceDetection | undefined,
): { ok: true; reference: ReferenceData } | { ok: false; reason: string; message: string } {
  const body = validateReference(id, version, frame, poses, worldPoses);
  if (poses.length > 1 || (faces?.count ?? 0) > 1) {
    return { ok: false, reason: "multiplePeople", message: "한 명만 나온 사진을 선택해 주세요." };
  }
  if (!body.ok && body.reason === "invalidImage") return body;

  const face = faces?.count === 1 ? faces.sample : undefined;
  const detectedPose = poses.length ? { frame, landmarks: poses[0] } : undefined;
  const association = face ? faceBodyAssociation(face, detectedPose) : "unconfirmed";
  if (association === "different") {
    return { ok: false, reason: "differentSubjects", message: "같은 인물의 얼굴과 자세가 보이는 사진을 선택해 주세요." };
  }
  if (body.ok) {
    return {
      ok: true,
      reference: {
        ...body.reference,
        kind: association === "matched" ? "hybrid" : "body",
        face: association === "matched" ? face : undefined,
        faceAnalysis: faces ? "complete" : "retry",
      },
    };
  }
  if (face && faceAxes.every(axis => Number.isFinite(face.direction[axis]))) {
    return {
      ok: true,
      reference: {
        id, analysisVersion: version, kind: "face-only", face, faceAnalysis: "complete",
        pose: { frame, landmarks: [] }, composition: face.composition,
      },
    };
  }
  if (!faces) return { ok: false, reason: "faceUnavailable", message: "얼굴 분석을 시작할 수 없습니다. 다시 시도해 주세요." };
  if (faces.count === 1) {
    return { ok: false, reason: "faceCoverage", message: "얼굴 방향을 확인할 수 있도록 한 사람의 얼굴이 충분히 크게 나온 사진을 선택해 주세요." };
  }
  return body;
}
