import type {
  CompositionMatchResult,
  MatchAssessment,
  MatchStatus,
  PoseMatchResult,
} from "./matching";
import type { FaceAxis, FaceAxisComparison, FaceComparisonSettings, FaceComparisonStatus, FaceEyeState } from "./face";
import type { CompositionData } from "./pose";
import type { ReferenceScope } from "./reference";
import type { CaptureDiagnostics } from "./capture-diagnostics";

export type CaptureMode = "pose" | "full-composition";

export interface MatchSnapshot {
  readonly referenceId: string;
  readonly mode: CaptureMode;
  /** Unix epoch milliseconds. */
  readonly capturedAtMs: number;
  /** Saved JPEG orientation. Older captures may have been horizontally reflected. */
  readonly mirrored?: boolean;
  readonly status: MatchStatus;
  /** Automatic capture accepted the frozen frame within the outer tolerance. */
  readonly captureMatch?: "acceptable";
  readonly scope?: ReferenceScope;
  readonly missingJoints?: readonly number[];
  readonly pose: MatchAssessment<{
    readonly matched: PoseMatchResult["matched"];
    readonly jointErrors: Readonly<PoseMatchResult["jointErrors"]>;
    readonly segmentErrors?: PoseMatchResult["segmentErrors"];
    readonly measurements?: PoseMatchResult["measurements"];
  }>;
  readonly composition?: MatchAssessment<Readonly<CompositionMatchResult>>;
  readonly framing?: {
    readonly targetBounds?: CompositionData;
    readonly currentBounds?: CompositionData;
    readonly sizeDelta?: number;
  };
  readonly face?: {
    readonly kind: "body" | "hybrid" | "face-only";
    readonly settings: FaceComparisonSettings;
    readonly axes: Readonly<Partial<Record<FaceAxis, FaceAxisComparison>>>;
    readonly direction: FaceComparisonStatus;
    readonly eyes: FaceComparisonStatus;
    readonly targetEyes?: FaceEyeState;
    readonly currentEyes?: FaceEyeState;
  };
  readonly diagnostics?: CaptureDiagnostics;
}

export interface CaptureResult {
  readonly photo: Blob;
  readonly snapshot: MatchSnapshot;
}
