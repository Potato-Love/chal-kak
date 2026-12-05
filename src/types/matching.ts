// Pose와 Composition의 독립적인 비교 결과 및 안내 타입입니다.

export interface PoseMeasurement {
  readonly targetDegrees: number;
  readonly currentDegrees: number;
  /** Shortest signed target-minus-current rotation for segments. */
  readonly deltaDegrees: number;
  readonly confidence: number;
  /** Sign of the current image-plane sweep from the proximal to distal ray. */
  readonly currentSweepDegrees?: number;
}

export interface SegmentMeasurement extends PoseMeasurement {
  readonly targetDirection: { readonly x: number; readonly y: number };
  readonly currentDirection: { readonly x: number; readonly y: number };
}

export interface PoseMatchResult {
  matched: boolean;
  jointErrors: Record<string, number>;
  segmentErrors?: Readonly<Record<string, number>>;
  /** Available only for measurements accepted by the same 2D matcher. */
  measurements?: {
    readonly joints: Readonly<Record<string, PoseMeasurement>>;
    readonly segments: Readonly<Record<string, SegmentMeasurement>>;
  };
}

export interface CompositionMatchResult {
  matched: boolean;
  positionError: number;
  sizeError: number;
  limbSizeDelta?: number;
  edgeErrors?: Readonly<Record<"left" | "right" | "top" | "bottom", number>>;
}

export interface MatchResult {
  pose: PoseMatchResult;
  composition?: CompositionMatchResult;
}

export interface GuidanceCue {
  type: "pose" | "composition";
  target: string;
  message: string;
  priority: number;
}

export type MatchStatus = "matched" | "not-matched" | "unavailable";

export type MatchAssessment<T> =
  | { readonly status: "available"; readonly result: T }
  | { readonly status: "unavailable" };

