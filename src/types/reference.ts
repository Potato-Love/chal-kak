import type { CaptureMode } from "./capture";
import type { CompositionData, FaceDirection, PoseData } from "./pose";

export interface ReferenceData {
  readonly id: string;
  readonly analysisVersion: string;
  readonly pose: PoseData;
  readonly composition: CompositionData;
  readonly faceDirection?: FaceDirection;
}

/** 검증을 통과한 분석을 사용자가 명시적으로 선택한 경우에만 생성한다. */
export interface ReferenceSelection {
  readonly reference: ReferenceData;
  readonly mode: CaptureMode;
  readonly selectedAtMs: number;
}

export interface LocalReference {
  readonly id: string;
  readonly label: string;
  readonly createdAt: number;
  readonly image: Blob;
  readonly analysis: ReferenceData;
}
