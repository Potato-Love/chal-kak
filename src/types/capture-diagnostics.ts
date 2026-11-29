import type { MatchStatus } from "./matching";

export type EyeStatus = "open" | "closed" | "unavailable";
export type SharpnessStatus = "clear" | "soft" | "unavailable";

export interface DirectionAssessment {
  readonly torso: MatchStatus;
  readonly head: MatchStatus;
}

export interface CaptureDiagnostics extends DirectionAssessment {
  readonly bodyLocal3D: MatchStatus;
  readonly eyes: EyeStatus;
  readonly sharpness: SharpnessStatus;
}
