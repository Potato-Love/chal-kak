import type { GuidanceGeometry, GuidanceVisual, GuideBounds, GuideLine, GuidePoint } from "../../types/guidance";
import type { FaceAxis, FaceAxisComparison } from "../../types/face";
import type { CompositionData, Landmark } from "../../types/pose";
import { guideFrame } from "../composition/composition-matcher";
import type { evaluateAdaptiveMatch } from "../guidance/adaptive-match";
import { bodyJointVisibility, inFrame, singleLimbLandmark, usableBodyJoint, usableLandmark, validProjectedSegment } from "../matching/match-policy";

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
type Arc = { readonly from: GuidePoint; readonly to: GuidePoint; readonly radius: number; readonly sweep: number };
export type CorrectionGeometry = GuidanceGeometry & {
  readonly facePlane?: FacePlane;
  readonly faceErrorRatio?: number;
  readonly angles?: { readonly current: number; readonly target: number };
  readonly arc?: Arc;
  readonly movement?: GuideLine;
  readonly rotationPlane?: { readonly center: GuidePoint; readonly rx: number; readonly ry: number };
  readonly schematicPath?: string;
  readonly highlight?: GuidePoint;
  readonly headRadius?: number;
};
const { width, height } = guideFrame;
const center = { x: width / 2, y: height / 2 };
const within = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const midpoint = (a: GuidePoint, b: GuidePoint): GuidePoint => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const length = (a: GuidePoint, b: GuidePoint) => Math.hypot(b.x - a.x, b.y - a.y);

const radians = (angle: number) => angle * Math.PI / 180;
const rotate = (point: GuidePoint, angle: number): GuidePoint => ({
  x: point.x * Math.cos(angle) - point.y * Math.sin(angle),
  y: point.x * Math.sin(angle) + point.y * Math.cos(angle),
});
const along = (point: GuidePoint, direction: GuidePoint, amount: number): GuidePoint => ({
  x: point.x + direction.x * amount, y: point.y + direction.y * amount,
});
const offset = (from: GuidePoint, to: GuidePoint): GuidePoint => ({ x: to.x - from.x, y: to.y - from.y });
const unit = (vector: GuidePoint): GuidePoint | undefined => {
  const norm = Math.hypot(vector.x, vector.y);
  return Number.isFinite(norm) && norm >= .01 ? { x: vector.x / norm, y: vector.y / norm } : undefined;
};

function facePlane(
  axis: "yawProxy" | "pitchProxy", measurement: FaceAxisComparison, area: GuideBounds, eyeLine: GuideLine, anchor: GuidePoint, mirror: boolean,
): FacePlane | undefined {
  const { current, target, error, tolerance } = measurement;
  if (current === undefined || error === undefined || ![current, target, error, tolerance].every(Number.isFinite) || tolerance <= 0) return;

  const [first, last] = eyeLine;
  // Face proxies use the ordered eye axis. Reverse the reflected eye order to keep local down in the reflected frame.
  const sign = mirror ? -1 : 1;
  const rotateDegrees = Math.atan2(sign * (last.y - first.y), sign * (last.x - first.x)) * 180 / Math.PI;
  const angle = radians(rotateDegrees);
  const rx = (area.right - area.left) * .43;
  const ry = (area.bottom - area.top) * .44;
  const extentX = Math.hypot(rx * Math.cos(angle), ry * Math.sin(angle));
  const extentY = Math.hypot(rx * Math.sin(angle), ry * Math.cos(angle));
  const scale = Math.min(1, (Math.min(anchor.x, width - anchor.x) - 4) / extentX,
    (Math.min(anchor.y, height - anchor.y) - 4) / extentY);
  const radiusX = rx * scale;
  const radiusY = ry * scale;
  if (radiusX < 5 || radiusY < 5) return;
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
  const points = match.body?.currentPoints;
  const joint = (index: number) => {
    const value = points?.[index];
    if (!points || !inFrame(value) || !(index in bodyJointVisibility)) return;
    const visible = match.body?.scope?.strictJoints?.includes(index)
      ? singleLimbLandmark(value) : usableBodyJoint(points, index as keyof typeof bodyJointVisibility);
    return visible ? pixel(value) : undefined;
  };
  const displayDirection = (direction: GuidePoint): GuidePoint => ({ x: mirror ? -direction.x : direction.x, y: direction.y });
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
      if (!anchor) return;
      const from = visual.joints && joint(visual.joints[0]);
      const to = visual.joints && joint(visual.joints[1]);
      const base = { anchor, size: 18 };
      if (!from || !to) return base;
      const currentLine = [from, to] as const;
      const current = visual.currentDirection;
      const target = visual.targetDirection;
      if (!current || !target) return { ...base, currentLine };
      const currentPlane = unit(displayDirection(current));
      const targetPlane = unit(displayDirection(target));
      const span = length(from, to);
      const imagePlane = unit(offset(from, to));
      if (!currentPlane || !targetPlane || !imagePlane || !validProjectedSegment(span, width)) return { ...base, currentLine };
      // Anchor the directional sketch to the observed segment. Use World Landmark only for the relative direction.
      const cameraAngle = Math.atan2(
        currentPlane.x * targetPlane.y - currentPlane.y * targetPlane.x,
        currentPlane.x * targetPlane.x + currentPlane.y * targetPlane.y,
      );
      if (Math.abs(cameraAngle) > Math.PI * .75 ||
          currentPlane.x * imagePlane.x + currentPlane.y * imagePlane.y < .5) return { ...base, currentLine };
      const ratio = within(Math.hypot(target.x, target.y) / Math.hypot(current.x, current.y), .55, 1.45);
      const endpoint = along(from, rotate(imagePlane, cameraAngle), span * ratio);
      const displacement = unit(offset(to, endpoint));
      const path = displacement ? `M ${to.x} ${to.y} Q ${(to.x + endpoint.x) / 2 - displacement.y * 6} ${(to.y + endpoint.y) / 2 + displacement.x * 6} ${endpoint.x} ${endpoint.y}` : undefined;
      return { ...base, currentLine, targetLine: [from, endpoint], schematicPath: path };
    }
    case "joint": {
      const [a, b, c] = visual.joints.map(joint);
      const anchor = b ?? c ?? a;
      if (!anchor) return;
      const base = {
        anchor, size: sizing(Math.min(a && b ? length(a, b) : 38, b && c ? length(b, c) : 38)),
        currentLine: a && b ? [a, b] as const : undefined,
        extraLine: b && c ? [b, c] as const : undefined,
      };
      const { turn, deltaDegrees, currentDegrees, targetDegrees } = visual;
      if (!a || !b || !c || !validProjectedSegment(Math.min(length(a, b), length(b, c)), width)) return base;
      const angles = currentDegrees !== undefined && targetDegrees !== undefined &&
        [currentDegrees, targetDegrees].every(Number.isFinite) ? { current: currentDegrees, target: targetDegrees } : undefined;
      if (!turn || !deltaDegrees || !Number.isFinite(deltaDegrees)) return { ...base, angles };
      const direction = unit(offset(b, c));
      if (!direction) return { ...base, angles };
      const sweep = Math.abs(deltaDegrees) * (turn === "clockwise" ? 1 : -1);
      const targetDirection = rotate(direction, radians(sweep));
      const radius = Math.min(35, Math.min(length(a, b), length(b, c)) * .63);
      return {
        ...base, angles,
        targetLine: [b, along(b, targetDirection, length(b, c))],
        arc: { from: along(b, direction, radius), to: along(b, targetDirection, radius), radius, sweep },
      };
    }
    case "segment": {
      const [a, b] = visual.joints.map(joint);
      const anchor = b ?? a;
      if (!anchor) return;
      const base = { anchor, size: sizing(a && b ? length(a, b) : 38), currentLine: a && b ? [a, b] as const : undefined };
      const direction = visual.targetDirection && unit(displayDirection(visual.targetDirection));
      if (!a || !b || !direction || !visual.direction || !validProjectedSegment(length(a, b), width)) return base;
      const target = along(a, direction, length(a, b));
      return { ...base, targetLine: [a, target], movement: [b, target] };
    }
    case "torso-yaw": {
      const shoulder = joint(visual.shoulder);
      const [a, b] = bodyJoints();
      if (!a || !b) return shoulder && { anchor: shoulder, size: 18 };
      const middle = midpoint(a, b);
      const base = { anchor: middle, size: sizing(length(a, b)), currentLine: [a, b] as const, highlight: shoulder };
      const { currentDegrees, targetDegrees } = visual;
      if (currentDegrees === undefined || targetDegrees === undefined || ![currentDegrees, targetDegrees].every(Number.isFinite)) return base;
      const rx = within(length(a, b) * .68, 18, 65);
      const ry = rx * .38;
      const rotationCenter = { x: middle.x, y: middle.y + ry * 1.2 };
      const point = (angle: number) => ({
        x: rotationCenter.x + rx * Math.sin(radians(angle)) * (mirror ? -1 : 1),
        y: rotationCenter.y + ry * Math.cos(radians(angle)),
      });
      const from = point(currentDegrees);
      const to = point(targetDegrees);
      const delta = ((targetDegrees - currentDegrees + 540) % 360) - 180;
      const clockwise = mirror ? delta > 0 : delta < 0;
      return {
        ...base, rotationPlane: { center: rotationCenter, rx, ry },
        extraLine: [rotationCenter, from], targetLine: [rotationCenter, to],
        schematicPath: `M ${from.x} ${from.y} A ${rx} ${ry} 0 0 ${clockwise ? 1 : 0} ${to.x} ${to.y}`,
      };
    }
    case "pose-head": {
      const point = (index: number) => {
        const candidate = points?.[index];
        return inFrame(candidate) && usableLandmark(candidate, .60) ? pixel(candidate) : undefined;
      };
      const nose = point(0);
      const left = point(7);
      const right = point(8);
      const ears = left && right && midpoint(left, right);
      const anchor = ears && nose ? midpoint(ears, nose) : nose ?? ears ?? left ?? right;
      if (!anchor) return;
      return {
        anchor, size: 18, headRadius: left && right ? within(length(left, right) * .6, 9, 40) : 12,
        currentLine: left && right ? [left, right] : undefined,
        extraLine: ears && nose ? [ears, nose] : undefined,
      };
    }
    case "torso-lean": {
      const [a, b, c, d] = bodyJoints();
      if (!a || !b || !c || !d) return;
      const hip = midpoint(c, d);
      const shoulder = midpoint(a, b);
      const span = length(hip, shoulder);
      const angle = (mirror ? -1 : 1) * visual.targetDegrees * Math.PI / 180;
      const target = { x: hip.x + span * Math.sin(angle), y: hip.y - span * Math.cos(angle) };
      const sweep = angle - Math.atan2(shoulder.x - hip.x, hip.y - shoulder.y);
      const radius = span * .8;
      return {
        anchor: shoulder, size: sizing(span), currentLine: [hip, shoulder], targetLine: [hip, target],
        arc: validProjectedSegment(radius, width) ? {
          from: { x: hip.x + (shoulder.x - hip.x) * .8, y: hip.y + (shoulder.y - hip.y) * .8 },
          to: { x: hip.x + (target.x - hip.x) * .8, y: hip.y + (target.y - hip.y) * .8 },
          radius, sweep: sweep * 180 / Math.PI,
        } : undefined,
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
      const boxX = (area.left + area.right) / 2;
      const nose = inFrame(face.nose) ? pixel(face.nose) : undefined;
      const middle = {
        x: within((boxX * 2 + eyes.x + (nose?.x ?? boxX)) / 4, area.left, area.right),
        y: (area.top + area.bottom) / 2,
      };
      const size = sizing(area.right - area.left);
      if (visual.kind === "eyes") return { anchor: eyes, size };
      const axis = visual.kind === "face-yaw" ? "yawProxy" : visual.kind === "face-pitch" ? "pitchProxy" : "rollDegrees";
      const comparison = faceAxes?.[axis];
      if (comparison?.status !== "not-matched" || !Number.isFinite(comparison.current)) return;
      if (visual.kind === "face-yaw" || visual.kind === "face-pitch") {
        const plane = facePlane(visual.kind === "face-yaw" ? "yawProxy" : "pitchProxy", comparison, area, currentLine, middle, mirror);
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
