import { useId } from "react";
import type { GuidanceGeometry, GuidanceVisual, GuideDirection } from "../../../types/guidance";
import type { CorrectionGeometry } from "../correction-geometry";
import { guideFrame } from "../../composition/composition-matcher";
import { correctionProgressPolicy } from "../../guidance/correction-progress";
import "./active-correction-guide.css";

const rotation: Record<GuideDirection, number> = { right: 0, down: 90, left: 180, up: -90 };

function Lines({ currentLine, targetLine, extraLine }: GuidanceGeometry) {
  return (
    <>
      {currentLine && <line data-current-axis="" x1={currentLine[0].x} y1={currentLine[0].y} x2={currentLine[1].x} y2={currentLine[1].y} />}
      {extraLine && <line x1={extraLine[0].x} y1={extraLine[0].y} x2={extraLine[1].x} y2={extraLine[1].y} />}
      {targetLine && <line data-target-axis="" x1={targetLine[0].x} y1={targetLine[0].y} x2={targetLine[1].x} y2={targetLine[1].y}
        strokeDasharray="4 5" strokeOpacity=".85" />}
    </>
  );
}

function FacePlane({ geometry }: { geometry: CorrectionGeometry }) {
  const id = useId();
  const { facePlane, anchor } = geometry;
  if (!facePlane) return null;
  const { radiusX, radiusY, rotateDegrees, currentPath, targetPath } = facePlane;
  return (
    <g data-face-plane="" transform={`translate(${anchor.x} ${anchor.y}) rotate(${rotateDegrees})`}>
      <ellipse rx={radiusX} ry={radiusY} stroke="white" strokeWidth="1" strokeOpacity=".5" />
      <defs><clipPath id={id}><ellipse rx={radiusX + 1} ry={radiusY + 1} /></clipPath></defs>
      <g clipPath={`url(#${id})`}>
        <path d={currentPath} data-current-axis="" />
        <path d={targetPath} data-target-axis="" strokeDasharray="4 4" />
      </g>
    </g>
  );
}

function Arrow({ direction, size, tip }: { direction: GuideDirection; size: number; tip: string }) {
  return <path transform={`rotate(${rotation[direction]})`} d={`M 8 0 H ${size}`} markerEnd={tip} />;
}

function Turn({ clockwise, size, tip }: { clockwise: boolean; size: number; tip: string }) {
  const side = clockwise ? 1 : -1;
  return <path d={`M ${-size * side} 0 A ${size} ${size} 0 0 ${clockwise ? 1 : 0} ${size * side} 0`} markerEnd={tip} />;
}

function Yaw({ direction, size, tip }: { direction: "left" | "right"; size: number; tip: string }) {
  const side = direction === "right" ? 1 : -1;
  return <path d={`M ${-side * size} 8 Q 0 ${size * .75} ${side * size} 8`} markerEnd={tip} />;
}

function Depth({ toward }: { toward: boolean }) {
  const chevron = toward ? "M 10 -3 L 14 0 L 10 3" : "M 14 -3 L 10 0 L 14 3";
  return (
    <>
      <circle r="6" strokeDasharray="2 3" />
      {[0, 90, 180, 270].map(angle => <path key={angle} d={chevron} transform={`rotate(${angle})`} />)}
      <circle r="11" data-depth-pulse={toward ? "toward" : "away"} />
    </>
  );
}

function Eyes({ state }: { state: "open" | "closed" | "unavailable" }) {
  return (
    <g transform="translate(0 -13)">
      {[-10, 10].map(x => (
        <g key={x} transform={`translate(${x} 0)`}>
          {state === "open" && <><path d="M -7 0 Q 0 -7 7 0 Q 0 7 -7 0 Z" /><circle r="1.6" fill="currentColor" /></>}
          {state === "closed" && <path d="M -7 -2 Q 0 5 7 -2 M -4 1 L -5 5 M 4 1 L 5 5" />}
          {state === "unavailable" && <path d="M -7 0 Q 0 -7 7 0 Q 0 7 -7 0 Z M -6 -6 L 6 6" />}
        </g>
      ))}
    </g>
  );
}

function CameraIcon() {
  return (
    <>
      <rect x="-9" y="-7" width="18" height="14" rx="3" />
      <circle r="3" />
      <path d="M -5 -7 L -3 -10 H 3 L 5 -7" />
    </>
  );
}

function glyph({ visual, size, tip, geometry }: { visual: GuidanceVisual; size: number; tip: string; geometry: CorrectionGeometry }) {
  switch (visual.kind) {
    case "joint":
      return <circle r="6" />;
    case "segment":
      return <circle r="6" />;
    case "depth":
      return <Depth toward={visual.direction === "toward"} />;
    case "torso-yaw":
      return geometry.rotationPlane ? null : <><circle r="6" /><Yaw direction={visual.direction} size={size} tip={tip} /></>;
    case "torso-lean":
      return <><circle r="5" />{!geometry.arc && <Arrow direction={visual.direction} size={size} tip={tip} />}</>;
    case "shoulder-tilt":
      return <><circle r="6" /><Arrow direction="up" size={size} tip={tip} /></>;
    case "face-yaw":
      return <Yaw direction={visual.direction} size={size} tip={tip} />;
    case "face-pitch": {
      const side = visual.direction === "up" ? -1 : 1;
      return <path d={`M 0 ${-side * size * .5} Q ${size * .65} 0 0 ${side * size * .62}`} markerEnd={tip} />;
    }
    case "face-roll":
      return <Turn clockwise={visual.direction === "clockwise"} size={size} tip={tip} />;
    case "eyes":
      return <Eyes state={visual.state} />;
    case "pose-head":
      return <>{geometry.headRadius && <circle r={geometry.headRadius} strokeDasharray="3 4" />}{visual.direction && <Yaw direction={visual.direction} size={size} tip={tip} />}</>;
    case "subject-move":
      return <><circle r="5" /><Arrow direction={visual.direction} size={size} tip={tip} /></>;
    case "camera-tilt":
      return <><CameraIcon /><Arrow direction={visual.direction} size={size} tip={tip} /></>;
    case "camera-distance":
      return <><CameraIcon /><path d={visual.direction === "toward" ? "M 0 24 V 12" : "M 0 12 V 24"} markerEnd={tip} /></>;
    case "framing": {
      const { bounds, anchor } = geometry;
      if (!bounds) return null;
      const left = Math.max(6, bounds.left) - anchor.x;
      const right = Math.min(guideFrame.width - 6, bounds.right) - anchor.x;
      const top = Math.max(6, bounds.top) - anchor.y;
      const bottom = Math.min(guideFrame.height - 6, bounds.bottom) - anchor.y;
      const c = Math.min(16, (right - left) / 3, (bottom - top) / 3);
      if (c < 4) return null;
      return <path d={`M ${left} ${top + c} V ${top} h ${c}
        M ${right - c} ${top} H ${right} v ${c}
        M ${right} ${bottom - c} V ${bottom} h ${-c}
        M ${left + c} ${bottom} H ${left} v ${-c}`} strokeDasharray="4 3" />;
    }
  }
}

export function visibleGlyphAnchor(geometry: GuidanceGeometry, extent: number) {
  return {
    x: Math.min(guideFrame.width - extent, Math.max(extent, geometry.anchor.x)),
    y: Math.min(guideFrame.height - extent, Math.max(extent, geometry.anchor.y)),
  };
}

export function ActiveCorrectionGuide({ visual, geometry, advisory, progress, near }: {
  visual: GuidanceVisual;
  geometry: CorrectionGeometry;
  advisory?: boolean;
  progress?: number;
  near?: boolean;
}) {
  const markerId = useId();
  const tip = `url(#${markerId})`;
  const size = Math.max(18, Math.min(visual.kind.startsWith("face-") ? 46 : 31, geometry.size));
  const { anchor } = geometry;
  const plane = geometry.facePlane;
  const faceLocalOffset = plane && (visual.kind === "face-yaw" || visual.kind === "face-pitch") && (
    visual.kind === "face-yaw" ? { x: 0, y: plane.radiusY + 12 } :
      { x: (anchor.x < guideFrame.width / 2 ? 1 : -1) * (plane.radiusX + 12), y: plane.radiusY * .38 }
  );
  const angle = (plane?.rotateDegrees ?? 0) * Math.PI / 180;
  const arrowAnchor = faceLocalOffset ? {
    x: anchor.x + faceLocalOffset.x * Math.cos(angle) - faceLocalOffset.y * Math.sin(angle),
    y: anchor.y + faceLocalOffset.x * Math.sin(angle) + faceLocalOffset.y * Math.cos(angle),
  } : anchor;
  const fixedAnchor = visual.kind === "framing" || visual.kind === "joint" || visual.kind === "segment";
  const glyphAnchor = fixedAnchor ? anchor : visibleGlyphAnchor({ ...geometry, anchor: arrowAnchor }, size + 7);
  const moved = !plane && (glyphAnchor.x !== anchor.x || glyphAnchor.y !== anchor.y);
  const error = progress ?? geometry.facePlane?.errorRatio ?? geometry.faceErrorRatio;
  const measured = error !== undefined && Number.isFinite(error);
  const faceMotion = visual.kind.startsWith("face-") && measured;
  const emphasis = measured ? .58 + .42 * Math.max(0, error) / (1.6 + Math.max(0, error)) : 1;
  const nearDepth = visual.kind === "depth" && (near ?? (measured && error <= correctionProgressPolicy.nearEnter));
  const { arc, movement, rotationPlane, schematicPath, highlight } = geometry;
  const targetEnd = (visual.kind === "joint" || visual.kind === "segment" || visual.kind === "depth") && geometry.targetLine?.[1];
  const direction = "direction" in visual ? visual.direction :
    visual.kind === "joint" ? visual.motion : visual.kind === "eyes" ? visual.state :
    visual.kind === "shoulder-tilt" ? "up" : undefined;
  return (
    <g data-testid="active-correction" data-kind={visual.kind} data-direction={direction} data-advisory={!!advisory} data-anchor-x={anchor.x} data-anchor-y={anchor.y}
      data-depth-near={nearDepth || undefined}
      data-camera-correction="" color={advisory ? "#7de8ff" : "#ffd36b"}
      stroke="currentColor" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <defs>
        <marker id={markerId} markerWidth="5" markerHeight="6" viewBox="0 0 5 6" refX="4" refY="3" orient="auto">
          <path d="M 1 1 L 4 3 L 1 5" fill="none" stroke="currentColor" strokeWidth="1.2" />
        </marker>
      </defs>
      {rotationPlane && <ellipse data-torso-plane="" cx={rotationPlane.center.x} cy={rotationPlane.center.y}
        rx={rotationPlane.rx} ry={rotationPlane.ry} strokeWidth="1" strokeOpacity=".55" />}
      <Lines {...geometry} />
      {targetEnd && <circle data-target-point="" cx={targetEnd.x} cy={targetEnd.y} r="3" strokeDasharray="2 2" />}
      {highlight && <circle data-highlight-point="" cx={highlight.x} cy={highlight.y} r="6" />}
      {arc && <path data-joint-arc={visual.kind === "joint" ? "" : undefined} data-sweep={arc.sweep}
        d={`M ${arc.from.x} ${arc.from.y} A ${arc.radius} ${arc.radius} 0 0 ${arc.sweep > 0 ? 1 : 0} ${arc.to.x} ${arc.to.y}`}
        markerEnd={tip} opacity={emphasis} />}
      {movement && <line data-segment-vector="" x1={movement[0].x} y1={movement[0].y} x2={movement[1].x} y2={movement[1].y}
        markerEnd={tip} opacity={emphasis} />}
      {schematicPath && <path data-schematic-path="" d={schematicPath} opacity={emphasis}
        strokeDasharray={visual.kind === "depth" ? "2 3" : undefined} markerEnd={visual.kind === "depth" ? undefined : tip} />}
      <FacePlane geometry={geometry} />
      {moved && <>
        <circle cx={anchor.x} cy={anchor.y} r="3" />
        <line x1={anchor.x} y1={anchor.y} x2={glyphAnchor.x} y2={glyphAnchor.y} strokeDasharray="2 4" />
      </>}
      <g transform={`translate(${glyphAnchor.x} ${glyphAnchor.y})`}>
        <g data-face-emphasis={faceMotion ? emphasis : undefined}
          data-face-local-arrow={faceLocalOffset ? angle * 180 / Math.PI : undefined}
          opacity={emphasis} transform={faceLocalOffset ? `rotate(${plane.rotateDegrees})` : undefined}>
          <g transform={visual.kind === "depth" ? `scale(${.75 + emphasis * .25})` : undefined}>
            {glyph({ visual, size: visual.kind === "framing" ? size : size * emphasis, tip, geometry })}
          </g>
        </g>
      </g>
    </g>
  );
}
