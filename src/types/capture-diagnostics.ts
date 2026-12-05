import type { MatchStatus } from "./matching";

export type EyeStatus = "open" | "closed" | "unavailable";
export type SharpnessStatus = "clear" | "soft" | "unavailable";

export const torsoAxes = ["yaw", "lean", "shoulderTilt"] as const;
export type TorsoAxis = typeof torsoAxes[number];

export interface TorsoMeasurement {
  readonly target?: number;
  readonly current?: number;
  readonly error?: number;
  readonly tolerance: number;
  readonly status: MatchStatus | "excluded";
  readonly evidence: "world-shoulders-and-hips" | "image-torso-axis" | "image-shoulders";
  /** Anatomical left is on this side of the unmirrored image. */
  readonly leftOnScreenRight?: boolean;
}

export interface DirectionAssessment {
  readonly torso: MatchStatus;
  readonly head: MatchStatus;
  readonly torsoAxes?: Readonly<Record<TorsoAxis, TorsoMeasurement>>;
}

export interface SpatialAngleComparison {
  readonly targetDegrees?: number;
  readonly currentDegrees?: number;
  readonly errorDegrees: number;
  readonly toleranceDegrees: number;
  readonly status: Exclude<MatchStatus, "unavailable">;
  readonly confidence?: number;
}

export interface CameraUnitDirection {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface SpatialSegmentComparison extends SpatialAngleComparison {
  /** Unit directions in the current camera basis. Positive Z is away from the camera. */
  readonly cameraDirections?: {
    readonly target: CameraUnitDirection;
    readonly current: CameraUnitDirection;
  };
}

export interface RelativeDepthComparison {
  /** World Z relative to the hip center, divided by torso length. Positive is away from the camera. */
  readonly target: number;
  readonly current: number;
  readonly error: number;
  /** Signed change in endpoint-to-parent Z, also in torso lengths. */
  readonly segmentError?: number;
  readonly confidence?: number;
}

export interface SpatialCoverage {
  /** Target membership is determined from the reference, independently of live evidence. */
  readonly target: readonly string[];
  readonly compared: readonly string[];
  readonly unavailable: readonly string[];
  readonly excluded: Readonly<Record<string, "scope" | "reference-unavailable">>;
  readonly targetCount: number;
  readonly comparedCount: number;
  readonly unavailableCount: number;
  readonly excludedCount: number;
  readonly ratio?: number;
  readonly completeness: "complete" | "partial" | "unavailable" | "excluded";
}

export interface SpatialAngleCoverage extends SpatialCoverage {
  readonly matchedCount: number;
  readonly mismatchedCount: number;
  readonly status: MatchStatus;
  readonly largestDifference?: { readonly part: string; readonly ratio: number };
}

export interface Body3DCoverage {
  readonly joints: SpatialAngleCoverage;
  readonly segments: SpatialAngleCoverage;
  readonly cameraDepth: SpatialCoverage & {
    readonly largestDifference?: { readonly part: string; readonly error: number };
  };
}

export interface Body3DDiagnostics {
  readonly status: MatchStatus;
  readonly scope?: "full" | "partial" | "single-limb";
  readonly segments: Readonly<Record<string, SpatialSegmentComparison>>;
  readonly joints: Readonly<Record<string, SpatialAngleComparison>>;
  readonly cameraDepth: Readonly<Record<string, RelativeDepthComparison>>;
  readonly evidence: "monocular-world-landmarks";
  readonly largestDifference?: { readonly kind: "joint" | "segment"; readonly part: string; readonly ratio: number };
  /** Older snapshots may omit per-metric coverage. */
  readonly coverage?: Body3DCoverage;
}

export interface CaptureDiagnostics extends DirectionAssessment {
  readonly bodyLocal3D: MatchStatus;
  readonly spatial?: Body3DDiagnostics;
  readonly eyes: EyeStatus;
  readonly sharpness: SharpnessStatus;
}
