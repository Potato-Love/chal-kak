import type { GuidanceGeometry, GuidanceVisual, GuideBounds, GuideLine, GuidePoint } from "../../types/guidance";
import type { FaceAxis, FaceAxisComparison } from "../../types/face";
import type { CompositionData, Landmark } from "../../types/pose";
import { guideFrame } from "../composition/composition-matcher";
import type { evaluateAdaptiveMatch } from "../guidance/adaptive-match";
import { inFrame, usableLandmark } from "../matching/match-policy";

type FaceAxes = Readonly<Partial<Record<FaceAxis, FaceAxisComparison>>>;
type GuideMatch = Pick<ReturnType<typeof evaluateAdaptiveMatch>, "body" | "currentFace" | "targetFace" | "currentBounds" | "targetBounds">
  & { axes?: FaceAxes };
type FacePlane = {
  readonly radiusX: number;
  readonly radiusY: number;
  readonly rotateDegrees: number;
  readonly currentPath: string;
  readonly targetPath: string;
  readonly errorRatio: number;
};
export type CorrectionGeometry = GuidanceGeometry & { readonly facePlane?: FacePlane; readonly faceErrorRatio?: number };
const { width, height } = guideFrame;
const center = { x: width / 2, y: height / 2 };
const within = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const midpoint = (a: GuidePoint, b: GuidePoint): GuidePoint => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const length = (a: GuidePoint, b: GuidePoint) => Math.hypot(b.x - a.x, b.y - a.y);

function facePlane(
  axis: "yawProxy" | "pitchProxy", measurement: FaceAxisComparison, area: GuideBounds, eyeLine: GuideLine, mirror: boolean,
): FacePlane | undefined {
  const { current, target, error, tolerance } = measurement;
  if (current === undefined || error === undefined || ![current, target, error, tolerance].every(Number.isFinite) || tolerance <= 0) return;
  const radiusX = within((area.right - area.left) * .39, 14, 51);
  const radiusY = within((area.bottom - area.top) * .37, 16, 64);
  const [first, last] = eyeLine;
  // The eye line is unoriented. Compute roll after display reflection, and keep the local right axis pointing right.
  const eyeAngle = Math.atan2(last.y - first.y, last.x - first.x) * 180 / Math.PI;
  const rotateDegrees = ((eyeAngle + 270) % 180) - 90;
  // Keep sign and ordering even at large proxy values while bounding the visual offset.
  const compress = (value: number) => value / Math.hypot(1, value);
  const path = (value: number) => {
    if (axis === "yawProxy") {
      const bend = compress(value * (mirror ? -3 : 3)) * .78 * radiusX;
      return `M ${bend * .33} ${-radiusY} Q ${bend * 1.36} 0 ${bend * .33} ${radiusY}`;
    }
    // The neutral position only places the schematic latitude on the ellipsoid. It is not an angle or match criterion.
    const rise = compress((value - .22) * 5) * .70 * radiusY;
    return `M ${-radiusX} ${rise * .37} Q 0 ${rise * 1.45} ${radiusX} ${rise * .37}`;
  };
  return { radiusX, radiusY, rotateDegrees, currentPath: path(current), targetPath: path(target), errorRatio: Math.abs(error) / tolerance };
}

export function correctionGeometry(visual: GuidanceVisual, match: GuideMatch, mirror: boolean, faceAxes = match.axes): CorrectionGeometry | undefined {
  // Directions arrive in display coordinates. Only landmark positions are reflected here.
  const pixel = ({ x, y }: GuidePoint): GuidePoint => ({ x: (mirror ? 1 - x : x) * width, y: y * height });
  const joint = (index: number) => {
    const value = match.body?.currentPoints[index];
    return inFrame(value) && usableLandmark(value, 0.45) ? pixel(value) : undefined;
  };
  const bounds = (composition?: CompositionData): GuideBounds | undefined => {
    if (!composition) return;
    const { left, right, top, bottom } = composition.bounds;
    return { left: (mirror ? 1 - right : left) * width, right: (mirror ? 1 - left : right) * width, top: top * height, bottom: bottom * height };
  };
  const line = (a: Landmark, b: Landmark): GuideLine => [pixel(a), pixel(b)];
  const bodyJoints = () => [joint(12), joint(11), joint(23), joint(24)];
  const sizing = (span: number) => within(span * 0.42, 14, 32);

  switch (visual.kind) {
    case "depth": {
      const anchor = joint(visual.joint);
      return anchor && { anchor, size: 18 };
    }
    case "joint": {
      const [a, b, c] = visual.joints.map(joint);
      if (!a || !b || !c) return;
      return {
        anchor: b, size: sizing(Math.min(length(a, b), length(b, c))),
        currentLine: [a, b],
        // The distal ray is highlighted without implying a target position on screen.
        extraLine: [b, c],
      };
    }
    case "segment": {
      const [a, b] = visual.joints.map(joint);
      return a && b && { anchor: b, size: sizing(length(a, b)), currentLine: [a, b] };
    }
    case "torso-yaw": {
      const anchor = joint(visual.shoulder);
      const [a, b] = bodyJoints();
      return anchor && a && b && { anchor, size: sizing(length(a, b)), currentLine: [a, b] };
    }
    case "torso-lean": {
      const [a, b, c, d] = bodyJoints();
      if (!a || !b || !c || !d) return;
      const hip = midpoint(c, d);
      const shoulder = midpoint(a, b);
      const span = length(hip, shoulder);
      const angle = (mirror ? -1 : 1) * visual.targetDegrees * Math.PI / 180;
      return {
        anchor: shoulder, size: sizing(span), currentLine: [hip, shoulder],
        targetLine: [hip, { x: hip.x + span * Math.sin(angle), y: hip.y - span * Math.cos(angle) }],
      };
    }
    case "shoulder-tilt": {
      const [a, b] = bodyJoints();
      const anchor = joint(visual.shoulder);
      if (!a || !b || !anchor) return;
      const middle = midpoint(a, b);
      const span = length(a, b) / 2;
      const angle = (mirror ? -1 : 1) * visual.targetDegrees * Math.PI / 180;
      const dx = span * Math.cos(angle);
      const dy = span * Math.sin(angle);
      return {
        anchor, size: sizing(span), currentLine: [a, b],
        targetLine: [{ x: middle.x - dx, y: middle.y - dy }, { x: middle.x + dx, y: middle.y + dy }],
      };
    }
    case "eyes":
    case "face-yaw":
    case "face-pitch":
    case "face-roll": {
      const face = match.currentFace;
      const area = bounds(face?.composition);
      if (!face || !area) return visual.kind === "eyes" && visual.state === "unavailable"
        ? { anchor: { x: center.x, y: height / 3 }, size: 20 } : undefined;
      const currentLine = line(...face.eyeLine);
      const eyes = midpoint(...currentLine);
      const middle = { x: eyes.x, y: (area.top + area.bottom) / 2 };
      const size = sizing(area.right - area.left);
      if (visual.kind === "eyes") return { anchor: eyes, size };
      const axis = visual.kind === "face-yaw" ? "yawProxy" : visual.kind === "face-pitch" ? "pitchProxy" : "rollDegrees";
      const comparison = faceAxes?.[axis];
      if (comparison?.status !== "not-matched" || !Number.isFinite(comparison.current)) return;
      if (visual.kind === "face-yaw" || visual.kind === "face-pitch") {
        const plane = facePlane(visual.kind === "face-yaw" ? "yawProxy" : "pitchProxy", comparison, area, currentLine, mirror);
        if (!plane) return;
        return {
          anchor: middle, size, facePlane: plane,
          bounds: area,
        };
      }
      const target = match.targetFace && line(...match.targetFace.eyeLine);
      const span = target && length(...target);
      if (!target || !span || comparison.error === undefined || comparison.tolerance <= 0) return;
      const scale = length(...currentLine) / (2 * span);
      const dx = (target[1].x - target[0].x) * scale;
      const dy = (target[1].y - target[0].y) * scale;
      return {
        anchor: eyes, size, currentLine, faceErrorRatio: Math.abs(comparison.error) / comparison.tolerance,
        targetLine: [{ x: eyes.x - dx, y: eyes.y - dy }, { x: eyes.x + dx, y: eyes.y + dy }],
      };
    }
    case "subject-move":
    case "camera-tilt":
    case "camera-distance": {
      const area = bounds(match.currentBounds);
      if (!area) return;
      const middle = { x: (area.left + area.right) / 2, y: (area.top + area.bottom) / 2 };
      const side = middle.x > width / 2 ? area.left - 17 : area.right + 17;
      const anchor = visual.kind === "subject-move"
        ? { x: middle.x, y: within(area.bottom + 15, 30, height - 35) }
        : { x: within(side, 28, width - 28), y: within(middle.y, 35, height - 35) };
      return { anchor, size: 25 };
    }
    case "framing": {
      const region = visual.region === "face" ? match.currentFace?.composition : match.currentBounds;
      const area = bounds(region) ?? { left: 65, top: 75, right: width - 65, bottom: height - 75 };
      return { anchor: center, size: 20, bounds: area };
    }
  }
}
