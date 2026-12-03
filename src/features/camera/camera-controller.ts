function stopStream(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

export type CameraFacing = "user" | "environment";

export interface ActiveCamera {
  facing?: CameraFacing;
  deviceId?: string;
}

export interface CameraRequest {
  facing: CameraFacing;
  previous?: ActiveCamera;
}

function cameraSettings(stream: MediaStream): ActiveCamera {
  const settings = stream.getVideoTracks()[0]?.getSettings();
  const facing = settings?.facingMode;
  return {
    facing: facing === "user" || facing === "environment" ? facing : undefined,
    deviceId: settings?.deviceId,
  };
}

function canRestore(error: unknown) {
  return error instanceof DOMException && ["OverconstrainedError", "NotFoundError", "NotReadableError"]
    .includes(error.name);
}

export async function openCameraPreview(
  video: HTMLVideoElement,
  signal: AbortSignal,
  devices: Pick<MediaDevices, "getUserMedia">,
  request: CameraRequest,
) {
  const previous = request.previous;
  try {
    const attachment = await attachCameraPreview(video, signal, async () => {
      const opened = await devices.getUserMedia({
        audio: false,
        video: { facingMode: previous ? { exact: request.facing } : { ideal: request.facing } },
      });
      const camera = cameraSettings(opened);
      const changedDevice = previous?.deviceId && camera.deviceId && previous.deviceId !== camera.deviceId;
      if (previous && (camera.facing ? camera.facing !== request.facing : !changedDevice)) {
        stopStream(opened);
        throw new DOMException("Requested camera unavailable", "OverconstrainedError");
      }
      return opened;
    });
    if (!attachment) return;
    const camera = cameraSettings(attachment.stream);
    return {
      ...attachment,
      camera: { ...camera, facing: camera.facing ?? (previous ? request.facing : undefined) },
      restored: false,
    };
  } catch (error) {
    if (!previous || signal.aborted || !canRestore(error)) throw error;
    const attachment = await attachCameraPreview(video, signal, () => devices.getUserMedia({
      audio: false,
      video: previous.deviceId ? { deviceId: { exact: previous.deviceId } } :
        { facingMode: { ideal: previous.facing ?? "environment" } },
    }));
    if (!attachment) return;
    return { ...attachment, camera: cameraSettings(attachment.stream), restored: true };
  }
}

export async function attachCameraPreview(
  video: HTMLVideoElement,
  signal: AbortSignal,
  requestStream: () => Promise<MediaStream>,
): Promise<{ stream: MediaStream; awaitingPlayback: boolean } | undefined> {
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
    if (!signal.aborted) return { stream, awaitingPlayback: false };
  } catch (error) {
    if (!signal.aborted && error instanceof DOMException && error.name === "NotAllowedError") {
      return { stream, awaitingPlayback: true };
    }
    signal.removeEventListener("abort", release);
    if (signal.aborted) return;
    release();
    throw error;
  }
}
