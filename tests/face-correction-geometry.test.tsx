import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActiveCorrectionGuide } from "../src/features/camera/components/active-correction-guide";
import { correctionGeometry } from "../src/features/camera/correction-geometry";
import type { FaceAxis, FaceAxisComparison, FaceSample } from "../src/types/face";

const area = { left: .2, right: .7, top: .2, bottom: .7 };
const face: FaceSample = {
  frame: { width: 300, height: 400 }, direction: {}, eyes: "open", eyeSpan: 100,
  composition: {
    bounds: area, margins: { left: .2, right: .3, top: .2, bottom: .3 },
    centerX: .45, centerY: .45, width: .5, height: .5,
  },
  eyeLine: [{ x: .3, y: .35 }, { x: .6, y: .42 }],
};
const sample = {
  body: undefined, currentFace: face, currentBounds: face.composition, targetBounds: face.composition,
  targetFace: { ...face, eyeLine: [{ x: .4, y: .4 }, { x: .5, y: .4 }] as const },
};

function axis(key: FaceAxis, current: number, target: number, tolerance: number) {
  return { [key]: { current, target, tolerance, error: target - current, status: "not-matched" } satisfies FaceAxisComparison };
}

describe("face correction geometry", () => {
  it("renders only the selected yaw axis pair and mirrors horizontal geometry and current roll once", () => {
    const axes = { ...axis("yawProxy", .12, -.07, .06), ...axis("pitchProxy", .25, .1, .075) };
    const visual = { kind: "face-yaw", direction: "left" } as const;
    const plain = correctionGeometry(visual, sample, false, axes)!;
    const mirror = correctionGeometry({ ...visual, direction: "right" }, sample, true, axes)!;
    expect(plain.anchor.x + mirror.anchor.x).toBeCloseTo(300);
    expect(plain.facePlane!.rotateDegrees).toBeCloseTo(-mirror.facePlane!.rotateDegrees);
    expect(plain.facePlane!.currentPath).toMatch(/^M [0-9]/);
    expect(mirror.facePlane!.currentPath).toMatch(/^M -[0-9]/);
    const markup = renderToStaticMarkup(<svg><ActiveCorrectionGuide visual={visual} geometry={plain} /></svg>);
    expect(markup.match(/data-current-axis/g)).toHaveLength(1);
    expect(markup.match(/data-target-axis/g)).toHaveLength(1);
    expect(markup).toContain('data-kind="face-yaw"');
  });

  it("separates high-end valid yaw estimates without tilting the screen-direction arrow", () => {
    const visual = { kind: "face-yaw", direction: "left" } as const;
    const geo = correctionGeometry(visual, sample, false, axis("yawProxy", .49, .4, .06))!;
    expect(geo.facePlane!.currentPath).not.toBe(geo.facePlane!.targetPath);
    expect(geo.facePlane!.rotateDegrees).not.toBe(0);
    const markup = renderToStaticMarkup(<svg><ActiveCorrectionGuide visual={visual} geometry={geo} /></svg>);
    expect(markup.match(/rotate\(/g)).toHaveLength(1);
  });

  it("keeps pitch latitude signs under mirror and decreases visual emphasis as error falls", () => {
    const visual = { kind: "face-pitch", direction: "up" } as const;
    const axes = axis("pitchProxy", .35, .2, .075);
    const geo = correctionGeometry(visual, sample, false, axes)!;
    const mirrored = correctionGeometry(visual, sample, true, axes)!;
    expect(geo.facePlane!.currentPath).toEqual(mirrored.facePlane!.currentPath);
    const adjusted = renderToStaticMarkup(<svg><ActiveCorrectionGuide visual={visual} geometry={geo} progress={1} /></svg>);
    expect(adjusted).toContain('data-face-emphasis="0.76"');
    expect(adjusted).toContain('data-direction="up"');
  });

  it("aligns the target eye line to current eye center and preserves the eye span", () => {
    const geo = correctionGeometry({ kind: "face-roll", direction: "counterclockwise" }, sample, false,
      axis("rollDegrees", 17, 0, 8.5))!;
    const [a, b] = geo.targetLine!;
    const [currentA, currentB] = geo.currentLine!;
    expect((a.x + b.x) / 2).toBeCloseTo(geo.anchor.x);
    expect(a.y).toBeCloseTo(b.y);
    expect(b.x - a.x).toBeCloseTo(Math.hypot(currentB.x - currentA.x, currentB.y - currentA.y));
  });

  it("suppresses a retained face cue when its current axis is unavailable", () => {
    const visual = { kind: "face-yaw", direction: "left" } as const;
    expect(correctionGeometry(visual, sample, false, { yawProxy: { target: 0, tolerance: .06, status: "unavailable" } })).toBeUndefined();
    expect(correctionGeometry(visual, sample, false, {
      yawProxy: { current: .01, target: 0, tolerance: .06, error: -.01, status: "matched" },
    })).toBeUndefined();
    expect(correctionGeometry(visual, { ...sample, currentFace: undefined }, false, axis("yawProxy", .2, 0, .06))).toBeUndefined();
  });
});
