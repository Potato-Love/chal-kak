import type { CompositionData, Landmark } from "../../types/pose";
import { inFrame, usableLandmark } from "../matching/match-policy";
import { poseAngles, poseSegments } from "../pose/pose-matcher";
import type { ReferenceScope } from "../../types/reference";
import { guideFrame } from "./composition-matcher";

type ScaleSignals = Record<string, number | undefined>;
const aspect = guideFrame.width / guideFrame.height;

function pixelLength(a?: Landmark, b?: Landmark) {
  if (!inFrame(a) || !inFrame(b) || !usableLandmark(a, 0.45) || !usableLandmark(b, 0.45)) return;
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}

function midpoint(a?: Landmark, b?: Landmark) {
  if (!inFrame(a) || !inFrame(b) || !usableLandmark(a, 0.45) || !usableLandmark(b, 0.45)) return;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function readScale(points: readonly Landmark[], bounds: CompositionData, scope?: ReferenceScope): ScaleSignals {
  if (scope?.kind === "single-limb") {
    const angle = poseAngles.find(([key]) => key === scope.angles[0]);
    if (!angle) return {};
    const [, a, b, c] = angle;
    return { first: pixelLength(points[a], points[b]), second: pixelLength(points[b], points[c]) };
  }
  const joint = (index: number) => !scope || scope.joints.includes(index) ? points[index] : undefined;
  const [left, right, leftHip, rightHip] = [11, 12, 23, 24].map(joint);
  const signals: ScaleSignals = {
    width: bounds.width * aspect, height: bounds.height,
    shoulders: pixelLength(left, right), hips: pixelLength(leftHip, rightHip),
    torso: pixelLength(midpoint(left, right), midpoint(leftHip, rightHip)),
  };
  if (scope?.kind === "partial") {
    for (const [name, a, b] of poseSegments) {
      if (scope.segments.includes(name)) signals[name] = pixelLength(joint(a), joint(b));
    }
  }
  return signals;
}

/** Relative size signals supplement framing. They never alter the composition verdict. */
export function corroboratedScale(target: ScaleSignals, current: ScaleSignals) {
  const values = Object.keys(target).flatMap(key => {
    const a = target[key];
    const b = current[key];
    return a !== undefined && b !== undefined && Math.min(a, b) >= 0.015
      ? [{ key, ratio: Math.log(a / b), delta: a - b }] : [];
  });
  if (values.length < 2 || !values.some(value => value.key !== "width" && value.key !== "height")) return;
  const ordered = values.map(value => value.ratio).sort((a, b) => a - b);
  const median = ordered[Math.floor(ordered.length / 2)];
  if (Math.abs(median) < 0.08 || ordered[ordered.length - 1] - ordered[0] > 0.18 ||
      !ordered.every(ratio => Math.sign(ratio) === Math.sign(median) && Math.abs(ratio) >= 0.035)) return;
  return values.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0].delta;
}

export function bodyScaleCorrection(
  targetPoints: readonly Landmark[], currentPoints: readonly Landmark[],
  targetBounds: CompositionData, currentBounds: CompositionData, scope?: ReferenceScope,
) {
  return corroboratedScale(readScale(targetPoints, targetBounds, scope), readScale(currentPoints, currentBounds, scope));
}
