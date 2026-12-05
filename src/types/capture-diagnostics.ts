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

export interface Body3DDiagnostics {
  readonly status: MatchStatus;
  readonly scope?: "full" | "partial" | "single-limb";
  readonly segments: Readonly<Record<string, SpatialAngleComparison>>;
  readonly joints: Readonly<Record<string, SpatialAngleComparison>>;
  readonly cameraDepth: Readonly<Record<string, RelativeDepthComparison>>;
  readonly evidence: "monocular-world-landmarks";
  readonly largestDifference?: { readonly kind: "joint" | "segment"; readonly part: string; readonly ratio: number };
}

export interface CaptureDiagnostics extends DirectionAssessment {
  readonly bodyLocal3D: MatchStatus;
  readonly spatial?: Body3DDiagnostics;
  readonly eyes: EyeStatus;
  readonly sharpness: SharpnessStatus;
}
