import { describe, expect, it } from "vitest";
import { depthCues } from "../src/features/guidance/depth-guidance";
import { compareTorso } from "../src/features/orientation/orientation-analyzer";
import { analyzeBody3D } from "../src/features/pose/body-local-3d-comparator";
import type { Landmark, PoseData } from "../src/types/pose";
import type { ReferenceScope } from "../src/types/reference";

const scope: ReferenceScope = {
  kind: "partial", joints: [11, 12, 13, 15, 23, 24], anchors: [11, 12, 23, 24],
  angles: ["leftElbow"], segments: ["leftUpperArm", "leftForearm"],
};

function pose(wristDepth = 0, rotationDegrees = 0, wristConfidence = 0.98): PoseData {
  const landmarks: Landmark[] = [];
  const worldLandmarks: Landmark[] = [];
  const angle = rotationDegrees * Math.PI / 180;
  for (const [index, x, y] of [
    [11, 0.65, 0.24], [12, 0.35, 0.24], [13, 0.72, 0.40],
    [15, 0.80, 0.50], [23, 0.62, 0.51], [24, 0.38, 0.51],
  ]) {
    const visibility = index === 15 ? wristConfidence : 0.98;
    const cameraX = x - 0.5;
    const depth = index === 15 ? wristDepth : 0;
    landmarks[index] = { x, y, visibility, presence: 0.98 };
    worldLandmarks[index] = {
      x: cameraX * Math.cos(angle) - depth * Math.sin(angle), y: y - 0.51,
      z: cameraX * Math.sin(angle) + depth * Math.cos(angle), visibility, presence: 0.98,
    };
  }
  return { frame: { width: 300, height: 400 }, landmarks, worldLandmarks };
}

describe("3D limb guide geometry", () => {
  it("represents the local target and current unit vectors in the current camera basis", () => {
    const reference = pose();
    const current = pose(0.31, 8);
    const spatial = analyzeBody3D(reference, current, scope);
    const vectors = spatial.segments.leftForearm.cameraDirections;
    expect(vectors).toBeDefined();
    if (!vectors) return;
    expect(Math.hypot(...Object.values(vectors.target))).toBeCloseTo(1);
    expect(Math.hypot(...Object.values(vectors.current))).toBeCloseTo(1);
    const angle = 8 * Math.PI / 180;
    const length = Math.hypot(0.08, 0.10);
    expect(vectors.target.x).toBeCloseTo(0.08 * Math.cos(angle) / length);
    expect(vectors.target.y).toBeCloseTo(0.10 / length);
    expect(vectors.target.z).toBeCloseTo(0.08 * Math.sin(angle) / length);
    expect(vectors.current.z).toBeGreaterThan(vectors.target.z);
    expect(spatial.coverage.segments.target).toEqual(["leftUpperArm", "leftForearm"]);
    expect(depthCues(spatial, compareTorso(reference, current, scope))).toContainEqual(expect.objectContaining({
      key: "depth:leftWrist:toward", advisory: true,
      visual: { kind: "depth", joint: 15, joints: [13, 15], direction: "toward",
        targetDirection: vectors.target, currentDirection: vectors.current },
    }));
  });

  it("retains the away glyph when an otherwise eligible target has contradictory projection evidence", () => {
    const reference = pose();
    const current = pose(-0.31);
    const torso = compareTorso(reference, current, scope);
    const spatial = analyzeBody3D(reference, current, scope);
    const vectors = spatial.segments.leftForearm.cameraDirections;
    expect(vectors).toBeDefined();
    if (!vectors) return;
    expect(depthCues(spatial, torso).find(cue => cue.part === "leftWrist")?.visual)
      .toMatchObject({ direction: "away", targetDirection: vectors.target });
    const conflicting = {
      ...spatial,
      segments: {
        ...spatial.segments,
        leftForearm: { ...spatial.segments.leftForearm, cameraDirections: { target: vectors.current, current: vectors.target } },
      },
    };
    expect(depthCues(conflicting, torso).find(cue => cue.part === "leftWrist")?.visual)
      .toEqual({ kind: "depth", joint: 15, direction: "away" });
  });

  it("omits the guide vectors below advisory confidence while keeping measured coverage", () => {
    const reference = pose();
    const current = pose(0.31, 0, 0.55);
    const spatial = analyzeBody3D(reference, current, scope);
    expect(spatial.coverage.segments.compared).toContain("leftForearm");
    expect(spatial.segments.leftForearm).toMatchObject({ status: "not-matched", confidence: 0.55 });
    expect(spatial.segments.leftForearm.cameraDirections).toBeUndefined();
    expect(depthCues(spatial, compareTorso(reference, current, scope)).map(cue => cue.part)).not.toContain("leftWrist");
  });
});
