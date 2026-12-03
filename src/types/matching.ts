// Pose와 Composition의 독립적인 비교 결과 및 안내 타입입니다.

export interface PoseMatchResult {
  matched: boolean;
  jointErrors: Record<string, number>;
  segmentErrors?: Readonly<Record<string, number>>;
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

