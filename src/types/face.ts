import type { CompositionData, FaceDirection, Landmark, PoseData } from "./pose";

export type FaceEyeState = "open" | "closed" | "wink" | "unknown";

export interface FaceBlendshape {
  readonly categoryName: string;
  readonly score: number;
}

/** Frame-local geometry in the original, unmirrored image. No face identity is retained. */
export interface FaceSample {
  readonly direction: Readonly<Partial<FaceDirection>>;
  readonly composition: CompositionData;
  readonly eyeSpan: number;
  readonly eyes: FaceEyeState;
  readonly frame: PoseData["frame"];
  readonly eyeLine: readonly [Landmark, Landmark];
  readonly nose?: Landmark;
  readonly directionAnchors?: Readonly<Partial<Record<FaceAxis, readonly Landmark[]>>>;
  readonly eyeStateAnchors?: readonly Landmark[];
}

export const faceAxes = ["yawProxy", "pitchProxy", "rollDegrees"] as const;
export type FaceAxis = typeof faceAxes[number];
export type FaceComparisonStatus = import("./matching").MatchStatus | "excluded" | "disabled";

export interface FaceComparisonSettings {
  readonly direction: boolean;
  readonly eyes: boolean;
}

export interface FaceAxisComparison {
  readonly target: number;
  readonly current?: number;
  readonly error?: number;
  readonly tolerance: number;
  readonly status: import("./matching").MatchStatus;
}
