const sampleIntervalMs = 100;
const sampleTimeoutMs = 500;

export function liveFrameAction(
  video: Pick<HTMLVideoElement, "paused" | "ended" | "readyState" | "videoWidth" | "videoHeight">,
  hasNewFrame: boolean,
  elapsedMs: number,
  hasLiveSample: boolean,
) {
  if (hasNewFrame && elapsedMs >= sampleIntervalMs && !video.paused && !video.ended &&
      video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) return "sample";
  return hasLiveSample && elapsedMs >= sampleTimeoutMs ? "expire" : "wait";
}

interface SubjectObservation {
  readonly sourceAt: number;
  readonly startedAt: number;
  readonly count: number;
}

/** Combine independent observations only within their freshness windows. */
export function frameSubjectStatus({
  pose, face, evaluatedAt, maxPoseAge, maxFaceAge, requireBody, association,
}: {
  pose: SubjectObservation;
  face?: SubjectObservation;
  evaluatedAt: number;
  maxPoseAge: number;
  maxFaceAge: number;
  requireBody: boolean;
  association: "matched" | "different" | "unconfirmed";
}) {
  const poseAge = evaluatedAt - pose.startedAt;
  if (poseAge < 0 || poseAge >= maxPoseAge) return "expired";
  if (pose.count > 1) return "multiple";
  if (!face) return "body-only";
  const faceAge = evaluatedAt - face.startedAt;
  if (faceAge < 0 || faceAge >= maxFaceAge) return "body-only";
  if (face.count > 1 || (association === "different" && face.sourceAt === pose.sourceAt)) return "multiple";
  if (association === "different" || (requireBody && association !== "matched")) return "body-only";
  return "paired";
}
