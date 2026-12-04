import type { Landmark } from "../../types/pose";
import type { FaceBlendshape } from "../../types/face";

export interface PublicationImageResult {
  width: number;
  height: number;
  landmarks: Landmark[][];
  worldLandmarks: Landmark[][];
  faceLandmarks: Landmark[][];
  faceBlendshapes: FaceBlendshape[][];
}

export type PublicationBrowserResult =
  | PublicationImageResult
  | { invalidImage: true }
  | { runtimeError: true };

export function runPublicationBrowser(
  image: Uint8Array,
  options: { executablePath?: string; deadline: AbortSignal; timeout: number },
): Promise<PublicationBrowserResult>;
