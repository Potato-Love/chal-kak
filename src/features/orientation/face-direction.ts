import type { FaceDirection, Landmark, PoseData } from "../../types/pose";
import { inFrame, matchPolicy, usableLandmark } from "../matching/match-policy";

const faceIntervalMs = 320;
const faceMaxAgeMs = 500;

export function faceSubject({ landmarks, frame }: PoseData) {
  const [nose, leftEye, rightEye] = [landmarks[0], landmarks[2], landmarks[5]];
  if (![nose, leftEye, rightEye].every(point => inFrame(point)) || !usableLandmark(nose, 0.65) || !usableLandmark(leftEye, 0.65) ||
      !usableLandmark(rightEye, 0.65)) return;
  const { width, height } = frame;
  const eyeGap = Math.hypot((leftEye.x - rightEye.x) * width, (leftEye.y - rightEye.y) * height);
  if (!Number.isFinite(eyeGap) || eyeGap < 10 || nose.x <= 0 || nose.x >= 1 ||
      nose.y <= 0 || nose.y >= 1 || Math.min(width, height) < 64) return;
  return {
    x: nose.x * width, y: nose.y * height, eyeGap, width, height,
    eyeX: (leftEye.x + rightEye.x) * width / 2,
    eyeY: (leftEye.y + rightEye.y) * height / 2,
  };
}

type FaceSubject = NonNullable<ReturnType<typeof faceSubject>>;

export function sameFaceSubject(a: FaceSubject, b: FaceSubject) {
  return a.width === b.width && a.height === b.height &&
    Math.max(a.eyeGap, b.eyeGap) <= 1.5 * Math.min(a.eyeGap, b.eyeGap) &&
    Math.hypot(a.x - b.x, a.y - b.y) <= Math.min(a.eyeGap, b.eyeGap);
}

export function faceDirectionsMatch(expected: FaceDirection, actual: FaceDirection) {
  const rollDelta = Math.abs(((expected.rollDegrees - actual.rollDegrees + 540) % 360) - 180);
  return Math.abs(expected.yawProxy - actual.yawProxy) <= matchPolicy.faceYawRatio &&
    Math.abs(expected.pitchProxy - actual.pitchProxy) <= matchPolicy.facePitchRatio &&
    rollDelta <= matchPolicy.faceRollDegrees;
}

interface TimedFace {
  readonly subject: FaceSubject;
  readonly direction: FaceDirection;
  readonly sampledAt: number;
}

export interface FaceTrackingState {
  readonly sample: TimedFace;
  readonly confirmed: boolean;
}

export function faceSampleDue(lastSampleAt: number, now: number) {
  return now - lastSampleAt >= faceIntervalMs;
}

export function observeFaceDirection(previous: FaceTrackingState | undefined, sample: TimedFace): FaceTrackingState {
  const prior = previous?.sample;
  // Confirm with two independent detections before reusing the direction on pose-only ticks.
  const confirmed = !!prior && sample.sampledAt > prior.sampledAt &&
    sample.sampledAt - prior.sampledAt < faceMaxAgeMs &&
    sameFaceSubject(prior.subject, sample.subject) && faceDirectionsMatch(prior.direction, sample.direction);
  return { sample, confirmed };
}

export function currentFaceDirection(state: FaceTrackingState | undefined, subject: FaceSubject, now: number) {
  return state?.confirmed && now - state.sample.sampledAt < faceMaxAgeMs &&
    sameFaceSubject(state.sample.subject, subject) ? state.sample.direction : undefined;
}

export function readFaceDirection(
  landmarks: readonly Landmark[],
  crop: { x: number; y: number; size: number },
  subject: FaceSubject,
): FaceDirection | undefined {
  const [nose, leftEye, rightEye, leftCheek, rightCheek, forehead, chin] =
    [1, 33, 263, 234, 454, 10, 152].map(index => landmarks[index]);
  if (![nose, leftEye, rightEye, leftCheek, rightCheek, forehead, chin].every(point =>
    point && point.x > 0 && point.x < 1 && point.y > 0 && point.y < 1,
  )) return;

  const dx = rightEye.x - leftEye.x;
  const dy = rightEye.y - leftEye.y;
  const eyeWidth = Math.hypot(dx, dy);
  const eyeWidthPx = eyeWidth * crop.size;
  if (eyeWidthPx < 18 || eyeWidthPx < subject.eyeGap * 0.65 || eyeWidthPx > subject.eyeGap * 2.5) return;
  const acrossX = dx / eyeWidth;
  const acrossY = dy / eyeWidth;
  const faceWidth = (rightCheek.x - leftCheek.x) * acrossX + (rightCheek.y - leftCheek.y) * acrossY;
  const faceHeight = -(chin.x - forehead.x) * acrossY + (chin.y - forehead.y) * acrossX;
  if (faceWidth * crop.size < 28 || faceHeight * crop.size < 32) return;
  const distance = Math.hypot(crop.x + nose.x * crop.size - subject.x, crop.y + nose.y * crop.size - subject.y);
  if (distance > faceWidth * crop.size * 0.35) return;
  const eyeX = crop.x + (leftEye.x + rightEye.x) * crop.size / 2;
  const eyeY = crop.y + (leftEye.y + rightEye.y) * crop.size / 2;
  if (Math.hypot(eyeX - subject.eyeX, eyeY - subject.eyeY) > faceWidth * crop.size * 0.25) return;

  const cheekOffsetX = nose.x - (leftCheek.x + rightCheek.x) / 2;
  const cheekOffsetY = nose.y - (leftCheek.y + rightCheek.y) / 2;
  const eyeOffsetX = nose.x - (leftEye.x + rightEye.x) / 2;
  const eyeOffsetY = nose.y - (leftEye.y + rightEye.y) / 2;
  return {
    yawProxy: (cheekOffsetX * acrossX + cheekOffsetY * acrossY) / faceWidth,
    pitchProxy: (-eyeOffsetX * acrossY + eyeOffsetY * acrossX) / faceHeight,
    rollDegrees: Math.atan2(dy, dx) * 180 / Math.PI,
  };
}
