import { describe, expect, it } from "vitest";
import { currentFaceDirection, faceSubject, observeFaceDirection, readFaceDirection, sameFaceSubject } from "../src/features/orientation/face-direction";
import { compareOrientation } from "../src/features/orientation/orientation-analyzer";
import type { Landmark, PoseData } from "../src/types/pose";

const frame = { width: 400, height: 600 };
const crop = { x: 100, y: 80, size: 200 };

function pose(noseX = 0.5): PoseData {
  const landmarks: Landmark[] = [];
  landmarks[0] = { x: noseX, y: 0.3 };
  landmarks[2] = { x: noseX + 0.04, y: 0.27 };
  landmarks[5] = { x: noseX - 0.04, y: 0.27 };
  landmarks[7] = { x: noseX + 0.06, y: 0.28 };
  landmarks[8] = { x: noseX - 0.06, y: 0.28 };
  return { frame, landmarks };
}

function face(): Landmark[] {
  const landmarks: Landmark[] = [];
  landmarks[1] = { x: 0.5, y: 0.5 };
  landmarks[33] = { x: 0.38, y: 0.40 };
  landmarks[263] = { x: 0.62, y: 0.40 };
  landmarks[234] = { x: 0.30, y: 0.53 };
  landmarks[454] = { x: 0.70, y: 0.53 };
  landmarks[10] = { x: 0.50, y: 0.25 };
  landmarks[152] = { x: 0.50, y: 0.75 };
  return landmarks;
}

describe("face direction", () => {
  it("estimates roll independently from yaw and pitch in a square crop", () => {
    const subject = faceSubject(pose())!;
    const original = readFaceDirection(face(), crop, subject)!;
    const quarterTurn = face().map(point => ({ x: 1 - point.y, y: point.x }));
    expect(original.yawProxy).toBeCloseTo(0);
    expect(original.pitchProxy).toBeCloseTo(0.2);
    expect(readFaceDirection(quarterTurn, crop, { ...subject, eyeX: 220, eyeY: 180 })).toEqual({
      yawProxy: expect.closeTo(original.yawProxy),
      pitchProxy: expect.closeTo(original.pitchProxy),
      rollDegrees: 90,
    });
  });

  it("rejects unstable pose anchors, clipped or small faces and a different subject", () => {
    const subject = faceSubject(pose())!;
    const weak = pose();
    (weak.landmarks as Landmark[])[2] = { ...weak.landmarks[2], visibility: 0.3 };
    expect(faceSubject(weak)).toBeUndefined();
    expect(sameFaceSubject(subject, faceSubject(pose(0.51))!)).toBe(true);
    expect(sameFaceSubject(subject, faceSubject(pose(0.65))!)).toBe(false);
    expect(readFaceDirection(face(), crop, faceSubject(pose(0.65))!)).toBeUndefined();
    expect(readFaceDirection(face(), crop, { ...subject, eyeX: subject.eyeX + 25 })).toBeUndefined();
    expect(readFaceDirection(face(), { ...crop, size: 60 }, subject)).toBeUndefined();
    const clipped = face();
    clipped[10] = { x: 0.5, y: -0.01 };
    expect(readFaceDirection(clipped, crop, subject)).toBeUndefined();
  });

  it("uses two independent, consistent detections and expires results from a previous subject", () => {
    const subject = faceSubject(pose())!;
    const direction = { yawProxy: 0, pitchProxy: 0.2, rollDegrees: 0 };
    const first = observeFaceDirection(undefined, { subject, direction, sampledAt: 0 });
    expect(currentFaceDirection(first, subject, 360)).toBeUndefined();
    const duplicate = observeFaceDirection(first, first.sample);
    expect(currentFaceDirection(duplicate, subject, 360)).toBeUndefined();
    const confirmed = observeFaceDirection(first, { subject, direction, sampledAt: 400 });
    expect(currentFaceDirection(confirmed, subject, 499)).toEqual(direction);
    expect(currentFaceDirection(confirmed, faceSubject(pose(0.65))!, 499)).toBeUndefined();
    expect(currentFaceDirection(confirmed, subject, 900)).toBeUndefined();
    const changed = observeFaceDirection(confirmed, { subject, direction: { ...direction, rollDegrees: 20 }, sampledAt: 800 });
    expect(currentFaceDirection(changed, subject, 801)).toBeUndefined();
  });

  it("compares face signals in pairs and falls back to pose when either is unavailable", () => {
    const reference = { yawProxy: 0, pitchProxy: 0.2, rollDegrees: 179 };
    const current = { ...reference, rollDegrees: -179 };
    expect(compareOrientation(pose(), pose(), { reference, current }).head).toBe("matched");
    for (const mismatch of [{ yawProxy: 0.11 }, { pitchProxy: 0.33 }, { rollDegrees: 160 }]) {
      expect(compareOrientation(pose(), pose(), { reference, current: { ...current, ...mismatch } }).head)
        .toBe("not-matched");
    }
    expect(compareOrientation(pose(), pose(), { reference }).head).toBe("matched");
    expect(compareOrientation(pose(), pose(), { current }).head).toBe("matched");
    expect(compareOrientation(pose(), undefined, { reference, current }).head).toBe("unavailable");
  });
});
