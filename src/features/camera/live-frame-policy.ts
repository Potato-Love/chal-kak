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
