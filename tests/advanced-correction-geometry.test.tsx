import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActiveCorrectionGuide } from "../src/features/camera/components/active-correction-guide";
import { correctionGeometry } from "../src/features/camera/correction-geometry";
import type { FaceSample } from "../src/types/face";
import type { GuidanceVisual } from "../src/types/guidance";
import type { Landmark } from "../src/types/pose";

function match(landmarks: Readonly<Record<number, Landmark>>) {
  const currentPoints: Landmark[] = [];
  for (const [index, point] of Object.entries(landmarks)) currentPoints[Number(index)] = point;
  type Body = NonNullable<Parameters<typeof correctionGeometry>[1]["body"]>;
  return {
    body: { currentPoints } as Body, currentBounds: undefined, targetBounds: undefined,
    currentFace: undefined, targetFace: undefined,
  };
}

const elbow = { 11: { x: .3, y: .3 }, 13: { x: .5, y: .3 }, 15: { x: .5, y: .5 } };

describe("local pose correction geometry", () => {
  it("uses the actual endpoint and angle delta, with reflection applied once", () => {
    const visual = {
      kind: "joint", joints: [11, 13, 15], motion: "extend", turn: "counterclockwise",
      currentDegrees: 90, targetDegrees: 130, deltaDegrees: -40,
    } as const;
    const plain = correctionGeometry(visual, match(elbow), false)!;
    expect(plain.angles).toEqual({ current: 90, target: 130 });
    expect(plain.extraLine?.[1]).toEqual({ x: 150, y: 200 });
    expect(plain.targetLine?.[1].x).toBeGreaterThan(plain.anchor.x);
    const end = plain.targetLine![1];
    expect(Math.hypot(end.x - plain.anchor.x, end.y - plain.anchor.y)).toBeCloseTo(80);
    expect(plain.arc?.sweep).toBe(-40);
    const mirrored = correctionGeometry({ ...visual, turn: "clockwise", deltaDegrees: 40 }, match(elbow), true)!;
    expect(mirrored.arc?.sweep).toBe(40);
    expect(mirrored.targetLine?.[1].x).toBeCloseTo(300 - end.x);
    expect(mirrored.targetLine?.[1].y).toBeCloseTo(end.y);

    const closer = correctionGeometry({ ...visual, deltaDegrees: -15, targetDegrees: 105 }, match(elbow), false)!;
    expect(Math.abs(closer.arc!.sweep)).toBeLessThan(Math.abs(plain.arc!.sweep));
    expect(renderToStaticMarkup(<svg><ActiveCorrectionGuide visual={visual} geometry={plain} /></svg>))
      .toContain('data-sweep="-40"');
  });

  it("keeps safe joint or segment emphasis at accepted visibility and omits unsupported direction", () => {
    const points = { 13: { x: .5, y: .3, visibility: .37 }, 15: { x: .5, y: .5, visibility: .32 } };
    const visual = { kind: "joint", joints: [11, 13, 15], motion: "bend" } as const;
    const joint = correctionGeometry(visual, match(points), false)!;
    expect(joint.anchor).toEqual({ x: 150, y: 120 });
    expect(joint.extraLine).toBeDefined();
    expect(joint.arc).toBeUndefined();
    expect(joint.targetLine).toBeUndefined();
    const fallback = correctionGeometry({ kind: "segment", joints: [13, 15] }, match({ 15: points[15] }), false)!;
    expect(fallback.anchor).toEqual({ x: 150, y: 200 });
    expect(fallback.movement).toBeUndefined();
  });

  it("uses a continuous diagonal from the current endpoint to the projected target", () => {
    const visual = {
      kind: "segment", joints: [13, 15], direction: "up-right", targetDirection: { x: 1, y: 0 },
    } as const;
    const plain = correctionGeometry(visual, match(elbow), false)!;
    expect(plain.targetLine).toEqual([{ x: 150, y: 120 }, { x: 230, y: 120 }]);
    expect(plain.movement).toEqual([{ x: 150, y: 200 }, { x: 230, y: 120 }]);
    const mirrored = correctionGeometry({ ...visual, direction: "up-left" }, match(elbow), true)!;
    expect(mirrored.movement).toEqual([{ x: 150, y: 200 }, { x: 70, y: 120 }]);
  });
});

describe("camera-relative schematics", () => {
  it("aligns a valid 3D target schematic to the measured limb, keeping the depth direction under reflection", () => {
    const visual = {
      kind: "depth", direction: "toward", joint: 15, joints: [13, 15],
      currentDirection: { x: 0, y: .8, z: .6 }, targetDirection: { x: .3, y: .8, z: -.5 },
    } as const;
    const plain = correctionGeometry(visual, match(elbow), false)!;
    const mirrored = correctionGeometry(visual, match(elbow), true)!;
    expect(plain.targetLine![1].x).toBeGreaterThan(plain.anchor.x);
    expect(mirrored.targetLine![1].x).toBeCloseTo(300 - plain.targetLine![1].x);
    const near = renderToStaticMarkup(<svg><ActiveCorrectionGuide visual={visual} geometry={plain} advisory progress={1.1} /></svg>);
    expect(near).toContain('data-depth-near="true"');
    expect(near).toContain('data-depth-pulse="toward"');
    expect(near).toContain('data-schematic-path=""');
    const unsupported = correctionGeometry({ ...visual, currentDirection: { x: 0, y: 0, z: 1 } }, match(elbow), false)!;
    expect(unsupported.anchor).toEqual(plain.anchor);
    expect(unsupported.targetLine).toBeUndefined();
  });

  it("mirrors a torso yaw schematic and highlights the same anatomical shoulder", () => {
    const body = match({ 11: { x: .65, y: .35 }, 12: { x: .35, y: .35 } });
    const visual = {
      kind: "torso-yaw", shoulder: 11, direction: "right", currentDegrees: -20, targetDegrees: 20,
    } as const;
    const plain = correctionGeometry(visual, body, false)!;
    const mirrored = correctionGeometry({ ...visual, direction: "left" }, body, true)!;
    expect(plain.rotationPlane).toBeDefined();
    expect(plain.schematicPath).toContain(" A ");
    expect(plain.highlight!.x).toBeCloseTo(195);
    expect(mirrored.highlight!.x).toBeCloseTo(105);
    expect(mirrored.targetLine![1].x).toBeCloseTo(300 - plain.targetLine![1].x);
  });

  it("shows shoulder correction without hips and a local lean path when hips are visible", () => {
    const shoulders = { 11: { x: .66, y: .40 }, 12: { x: .36, y: .34 } };
    const shoulder = correctionGeometry({
      kind: "shoulder-tilt", shoulder: 11, targetDegrees: 0,
    }, match(shoulders), false)!;
    expect(shoulder.anchor).toEqual({ x: 198, y: 160 });
    expect(shoulder.targetLine?.[0].y).toBe(shoulder.targetLine?.[1].y);
    const body = match({ ...shoulders, 23: { x: .55, y: .65 }, 24: { x: .38, y: .65 } });
    const lean = correctionGeometry({ kind: "torso-lean", direction: "left", targetDegrees: -10 }, body, false)!;
    expect(lean.arc!.sweep).toBeLessThan(0);
    expect(lean.currentLine?.[0]).toEqual(lean.targetLine?.[0]);
  });

  it("shows Pose-only head landmarks without requiring a face sample or inventing pitch", () => {
    const visual = { kind: "pose-head" } as const;
    const body = match({ 0: { x: .48, y: .31 }, 7: { x: .4, y: .32 }, 8: { x: .6, y: .33 } });
    const geo = correctionGeometry(visual, body, false)!;
    expect(geo.currentLine).toBeDefined();
    expect(geo.extraLine).toBeDefined();
    expect(geo.facePlane).toBeUndefined();
    expect(renderToStaticMarkup(<svg><ActiveCorrectionGuide visual={visual} geometry={geo} advisory /></svg>))
      .not.toContain("marker-end");
  });
});

describe("face guide scale and placement", () => {
  function face(left: number, right: number, top: number, bottom: number): FaceSample {
    const span = right - left;
    const eyeY = top + (bottom - top) * .35;
    return {
      frame: { width: 300, height: 400 }, direction: {}, eyes: "open", eyeSpan: span * .5,
      eyeLine: [{ x: left + span * .25, y: eyeY }, { x: left + span * .75, y: eyeY + span * .16 }],
      composition: {
        bounds: { left, right, top, bottom }, margins: { left, right: 1 - right, top, bottom: 1 - bottom },
        centerX: (left + right) / 2, centerY: (top + bottom) / 2, width: span, height: bottom - top,
      },
    };
  }

  it("preserves the directed face axis beyond 90° and reflects it once", () => {
    const sample = { ...face(.10, .90, .10, .90),
      eyeLine: [{ x: .65, y: .32 }, { x: .40, y: .60 }] as const };
    const visual: GuidanceVisual = { kind: "face-pitch", direction: "up" };
    const axes = { pitchProxy: { current: .4, target: .1, tolerance: .1, error: -.3, status: "not-matched" as const } };
    const plain = correctionGeometry(visual, { ...match({}), currentFace: sample }, false, axes)!;
    const mirrored = correctionGeometry(visual, { ...match({}), currentFace: sample }, true, axes)!;
    expect(plain.facePlane!.rotateDegrees).toBeGreaterThan(90);
    expect(mirrored.facePlane!.rotateDegrees).toBeCloseTo(-plain.facePlane!.rotateDegrees);
    expect(mirrored.facePlane!.currentPath).toBe(plain.facePlane!.currentPath);
  });

  it("grows for close-ups and keeps a rotated plane inside the margins near an edge", () => {
    const visual: GuidanceVisual = { kind: "face-yaw", direction: "left" };
    const geometry = (currentFace: FaceSample) => correctionGeometry(visual, { ...match({}), currentFace }, false, {
      yawProxy: { current: .4, target: .1, tolerance: .1, error: -.3, status: "not-matched" },
    })!;
    const small = geometry(face(.4, .58, .25, .51));
    const close = geometry(face(.1, .9, .1, .9));
    const edge = geometry(face(.00, .5, .01, .74));
    expect(close.facePlane!.radiusX).toBeGreaterThan(small.facePlane!.radiusX * 2);
    expect(close.facePlane!.radiusY).toBeGreaterThan(64);
    const { radiusX, radiusY, rotateDegrees } = edge.facePlane!;
    const angle = rotateDegrees * Math.PI / 180;
    const extentX = Math.hypot(radiusX * Math.cos(angle), radiusY * Math.sin(angle));
    expect(edge.anchor.x - extentX).toBeGreaterThanOrEqual(3.99);
    const markup = renderToStaticMarkup(<svg><ActiveCorrectionGuide visual={visual} geometry={edge} /></svg>);
    expect(markup).toContain("data-face-local-arrow");
    expect(markup.match(/rotate\(/g)).toHaveLength(2);
  });
});
