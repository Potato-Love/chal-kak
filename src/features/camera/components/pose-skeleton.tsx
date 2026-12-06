import type { MatchStatus } from "../../../types/matching";
import { guideFrame } from "../../composition/composition-matcher";
import type { evaluateLiveMatch } from "../../guidance/live-match";
import { inFrame, isAdvisoryJointAngle, jointAngleTolerance, segmentAngleTolerance, usableLandmark, withinAngleTolerance } from "../../matching/match-policy";
import { poseAngles, poseSegments } from "../../pose/pose-matcher";

const connections = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
  [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28],
] as const;
const joints = [11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28] as const;
const colors = { matched: "#6ee7a5", "not-matched": "#facc62", unavailable: "#d4d4d4", context: "#d4d4d4" };

function partStatus(error: number | undefined, tolerance: number, inView: boolean, advisory = false): MatchStatus {
  if (error === undefined || !inView) return "unavailable";
  return (advisory ? error < tolerance : withinAngleTolerance(error, tolerance)) ? "matched" : "not-matched";
}

export function PoseSkeleton({ body }: { body: ReturnType<typeof evaluateLiveMatch> }) {
  const { scope, points, currentPoints, poseParts } = body;
  const { width, height } = guideFrame;
  const visible = (...indices: number[]) => indices.every(index => inFrame(currentPoints[index]));
  return (
    <g strokeLinecap="round" fill="none">
      {connections.map(([from, to]) => {
        if (scope && (!scope.joints.includes(from) || !scope.joints.includes(to))) return null;
        const a = points[from];
        const b = points[to];
        if (!usableLandmark(a, 0.25) || !usableLandmark(b, 0.25)) return null;
        const segment = poseSegments.find(([, start, end]) => start === from && end === to);
        const name = segment?.[0];
        const compared = name && (!scope || scope.segments.includes(name));
        const state = compared ? partStatus(poseParts?.segmentErrors?.[name], segmentAngleTolerance(name, scope?.kind), visible(from, to)) : "context";
        return <line key={`${from}-${to}`} data-body-part={compared ? name : undefined} data-part-status={state}
          x1={a.x * width} y1={a.y * height} x2={b.x * width} y2={b.y * height}
          stroke={colors[state]} strokeWidth={state === "context" ? 1.5 : 3}
          strokeDasharray={state === "unavailable" ? "3 4" : undefined} opacity={state === "context" ? 0.45 : undefined} />;
      })}
      {joints.map(index => {
        if (scope && !scope.joints.includes(index)) return null;
        const point = points[index];
        if (!usableLandmark(point, 0.25)) return null;
        const angle = poseAngles.find(([, , joint]) => joint === index);
        const name = angle?.[0];
        const compared = angle && (!scope || scope.angles.includes(angle[0]));
        const advisory = name && isAdvisoryJointAngle(name);
        const error = name ? poseParts?.jointErrors[name] : undefined;
        const state = compared
          ? partStatus(error, jointAngleTolerance(angle[0]), visible(angle[1], angle[2], angle[3]), !!advisory)
          : "context";
        return <circle key={index} data-body-part={compared ? name : undefined} data-part-status={state}
          cx={point.x * width} cy={point.y * height} r={state === "not-matched" ? 3.5 : 2.5}
          stroke={colors[state]} strokeWidth="1.5" fill={state === "matched" ? colors[state] : "none"}
          strokeDasharray={state === "unavailable" || advisory ? "2 2" : undefined}
          opacity={state === "context" || advisory ? 0.55 : undefined} />;
      })}
    </g>
  );
}
