import type { Landmark, PoseData } from "../../types/pose";

export const faceCropResolution: number;
export function normalizeFaceLandmarks(landmarks: readonly Landmark[]): readonly Landmark[];

export function faceSubject(pose: PoseData): {
  x: number; y: number; eyeGap: number; width: number; height: number; eyeX: number; eyeY: number;
} | undefined;

interface FaceCrop {
  readonly x: number;
  readonly y: number;
  readonly size: number;
}

export function faceDetectionCrop(pose: PoseData, minimumSide?: number): FaceCrop | undefined;

export function mapCroppedFaceLandmarks(
  landmarks: readonly Landmark[], frame: PoseData["frame"], crop: FaceCrop,
): Landmark[];
