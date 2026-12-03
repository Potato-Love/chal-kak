import type { CaptureMode } from "./capture";
import type { CompositionData, FaceDirection, PoseData } from "./pose";

export interface ReferenceScope {
  readonly kind: "full" | "partial" | "single-limb";
  readonly angles: readonly string[];
  readonly segments: readonly string[];
  readonly joints: readonly number[];
  readonly anchors: readonly number[];
  readonly strictJoints?: readonly number[];
}

export interface ReferenceData {
  readonly id: string;
  readonly analysisVersion: string;
  readonly scope?: ReferenceScope;
  readonly faceAnalysis?: "not-applicable" | "retry" | "complete";
  readonly pose: PoseData;
  readonly composition: CompositionData;
  readonly faceDirection?: FaceDirection;
}

export interface ReferenceRelationTarget {
  readonly key: string;
  readonly revision?: string;
  readonly label: string;
}

export interface ReferenceRelation extends ReferenceRelationTarget {
  readonly bookmarkedAt?: number;
  readonly lastUsedAt?: number;
  readonly sourceBucket?: "capture-photos" | "personal-references";
  readonly objectName?: string;
  readonly aliasKey?: string;
  readonly aliasRevision?: string;
}

/** 검증을 통과한 분석을 사용자가 명시적으로 선택한 경우에만 생성한다. */
export interface ReferenceSelection {
  readonly reference: ReferenceData;
  readonly mode: CaptureMode;
  readonly selectedAtMs: number;
  readonly relation?: ReferenceRelationTarget;
  /** In-memory image used by the Camera reference thumbnail. */
  readonly previewImage?: string | Blob;
}

export interface LocalReference {
  readonly id: string;
  readonly label: string;
  readonly createdAt: number;
  readonly image: Blob;
  readonly analysis: ReferenceData;
}
