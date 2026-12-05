export type GuideDirection = "left" | "right" | "up" | "down";
export type GuideMovement = GuideDirection | "up-left" | "up-right" | "down-left" | "down-right";
export type GuideVector3 = { readonly x: number; readonly y: number; readonly z: number };
export type GuideTurn = "clockwise" | "counterclockwise";

export type GuidanceVisual =
  | { kind: "joint"; joints: readonly [number, number, number]; motion?: "bend" | "extend"; turn?: GuideTurn; deltaDegrees?: number; currentDegrees?: number; targetDegrees?: number }
  | { kind: "segment"; joints: readonly [number, number]; direction?: GuideMovement; targetDirection?: GuidePoint }
  | { kind: "depth"; joint: number; direction: "toward" | "away"; joints?: readonly [number, number]; targetDirection?: GuideVector3; currentDirection?: GuideVector3 }
  | { kind: "torso-yaw"; shoulder: number; direction: "left" | "right"; targetDegrees?: number; currentDegrees?: number }
  | { kind: "torso-lean"; direction: "left" | "right"; targetDegrees: number }
  | { kind: "shoulder-tilt"; shoulder: number; targetDegrees: number }
  | { kind: "face-yaw"; direction: "left" | "right" }
  | { kind: "face-pitch"; direction: "up" | "down" }
  | { kind: "face-roll"; direction: GuideTurn }
  | { kind: "pose-head"; direction?: "left" | "right" }
  | { kind: "eyes"; state: "open" | "closed" | "unavailable" }
  | { kind: "subject-move" | "camera-tilt"; direction: GuideDirection }
  | { kind: "camera-distance"; direction: "toward" | "away" }
  | { kind: "framing"; region: "body" | "face" };

export type GuidePoint = { readonly x: number; readonly y: number };
export type GuideLine = readonly [GuidePoint, GuidePoint];
export type GuideBounds = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };

/** Display pixels in the 3:4 SVG viewBox, with horizontal reflection already applied. */
export interface GuidanceGeometry {
  readonly anchor: GuidePoint;
  readonly size: number;
  readonly currentLine?: GuideLine;
  readonly extraLine?: GuideLine;
  readonly targetLine?: GuideLine;
  readonly bounds?: GuideBounds;
}

export interface GuidanceEvidence {
  readonly space: "source-image" | "capture-frame" | "display" | "camera-3d" | "body-local";
  readonly unit: "degrees" | "image-ratio" | "torso-length";
  readonly target?: number;
  readonly current?: number;
  readonly normalizedError?: number;
  /** Minimum supplied landmark confidence, when the model exposes it. */
  readonly confidence?: number;
}
