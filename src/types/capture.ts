import type {
  CompositionMatchResult,
  MatchAssessment,
  MatchStatus,
  PoseMatchResult,
} from "./matching";

export type CaptureMode = "pose" | "full-composition";

export interface MatchSnapshot {
  readonly referenceId: string;
  readonly mode: CaptureMode;
  /** Unix epoch milliseconds. */
  readonly capturedAtMs: number;
  readonly status: MatchStatus;
  readonly pose: MatchAssessment<{
    readonly matched: PoseMatchResult["matched"];
    readonly jointErrors: Readonly<PoseMatchResult["jointErrors"]>;
    readonly segmentErrors?: PoseMatchResult["segmentErrors"];
  }>;
  readonly composition?: MatchAssessment<Readonly<CompositionMatchResult>>;
  readonly orientation?: MatchStatus;
}

export interface CaptureResult {
  readonly photo: Blob;
  readonly snapshot: MatchSnapshot;
}
