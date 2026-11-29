function stopStream(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

export async function attachCameraPreview(
  video: HTMLVideoElement,
  signal: AbortSignal,
  requestStream: () => Promise<MediaStream>,
): Promise<void> {
  if (signal.aborted) return;

  const stream = await requestStream();
  if (signal.aborted) {
    stopStream(stream);
    return;
  }

  const release = () => {
    stopStream(stream);
    if (video.srcObject === stream) video.srcObject = null;
  };
  signal.addEventListener("abort", release, { once: true });
  try {
    video.srcObject = stream;
    await video.play();
  } catch (error) {
    signal.removeEventListener("abort", release);
    if (signal.aborted) return;
    release();
    throw error;
  }
}
