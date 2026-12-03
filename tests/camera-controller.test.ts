import { describe, expect, it, vi } from "vitest";
import { attachCameraPreview, openCameraPreview } from "../src/features/camera/camera-controller";

function fixtures() {
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
  const video = { srcObject: null, play: vi.fn().mockResolvedValue(undefined) };
  const controller = new AbortController();
  return { stop, stream, video, controller, element: video as unknown as HTMLVideoElement };
}

function cameraStream(settings: MediaTrackSettings) {
  const stop = vi.fn();
  const track = { stop, getSettings: () => settings };
  const stream = { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream;
  return { stream, stop };
}

describe("camera preview lifecycle", () => {
  it("stops a late stream without ever attaching it", async () => {
    const { stop, stream, video, controller, element } = fixtures();
    let resolveStream!: (value: MediaStream) => void;
    const pending = new Promise<MediaStream>(resolve => { resolveStream = resolve; });
    const opened = attachCameraPreview(element, controller.signal, () => pending);
    controller.abort();
    resolveStream(stream);
    await opened;

    expect(stop).toHaveBeenCalledOnce();
    expect(video.srcObject).toBeNull();
    expect(video.play).not.toHaveBeenCalled();
  });

  it("releases an attached stream when the preview closes", async () => {
    const { stop, stream, video, controller, element } = fixtures();
    await attachCameraPreview(element, controller.signal, async () => stream);
    expect(video.srcObject).toBe(stream);
    controller.abort();
    expect(video.srcObject).toBeNull();
    expect(stop).toHaveBeenCalledOnce();
  });

  it("releases the stream when playback fails", async () => {
    const { stop, stream, video, controller, element } = fixtures();
    video.play.mockRejectedValue(new Error("Playback failed"));
    await expect(attachCameraPreview(element, controller.signal, async () => stream))
      .rejects.toThrow("Playback failed");
    expect(video.srcObject).toBeNull();
    expect(stop).toHaveBeenCalledOnce();
  });

  it("keeps a permitted stream attached when autoplay is blocked", async () => {
    const { stop, stream, video, controller, element } = fixtures();
    video.play.mockRejectedValueOnce(new DOMException("Gesture required", "NotAllowedError"));
    await expect(attachCameraPreview(element, controller.signal, async () => stream)).resolves.toEqual({
      stream, awaitingPlayback: true,
    });
    expect(video.srcObject).toBe(stream);
    expect(stop).not.toHaveBeenCalled();
    controller.abort();
    expect(video.srcObject).toBeNull();
    expect(stop).toHaveBeenCalledOnce();
  });
});

describe("camera switching", () => {
  it("prefers the rear camera on entry and requires the requested direction on switch", async () => {
    const { element, controller } = fixtures();
    const rear = cameraStream({ facingMode: "environment", deviceId: "rear" });
    const front = cameraStream({ facingMode: "user", deviceId: "front" });
    const getUserMedia = vi.fn().mockResolvedValueOnce(rear.stream).mockResolvedValueOnce(front.stream);
    const devices = { getUserMedia };
    const first = await openCameraPreview(element, controller.signal, devices, { facing: "environment" });
    expect(getUserMedia).toHaveBeenNthCalledWith(1, {
      audio: false, video: { facingMode: { ideal: "environment" } },
    });
    controller.abort();
    expect(rear.stop).toHaveBeenCalledOnce();

    const switchController = new AbortController();
    const second = await openCameraPreview(element, switchController.signal, devices, {
      facing: "user", previous: first?.camera,
    });
    expect(getUserMedia).toHaveBeenNthCalledWith(2, { audio: false, video: { facingMode: { exact: "user" } } });
    expect(second).toMatchObject({ camera: { facing: "user", deviceId: "front" }, restored: false });
    expect(element.srcObject).toBe(front.stream);
    switchController.abort();
  });

  it("discards an incorrectly returned stream and restores the last device when available", async () => {
    const { element, video, controller } = fixtures();
    const wrong = cameraStream({ deviceId: "rear" });
    const restored = cameraStream({ facingMode: "environment", deviceId: "rear" });
    const getUserMedia = vi.fn().mockResolvedValueOnce(wrong.stream).mockResolvedValueOnce(restored.stream);
    const result = await openCameraPreview(element, controller.signal, { getUserMedia }, {
      facing: "user", previous: { facing: "environment", deviceId: "rear" },
    });
    expect(wrong.stop).toHaveBeenCalledOnce();
    expect(video.play).toHaveBeenCalledOnce();
    expect(getUserMedia).toHaveBeenNthCalledWith(2, { audio: false, video: { deviceId: { exact: "rear" } } });
    expect(result).toMatchObject({ camera: { facing: "environment" }, restored: true });
    expect(element.srcObject).toBe(restored.stream);
    controller.abort();
  });

  it("does not recover or attach a camera if the switch finishes after leaving the route", async () => {
    const { element, controller } = fixtures();
    let rejectSwitch!: (error: DOMException) => void;
    const getUserMedia = vi.fn(() => new Promise<MediaStream>((_, reject) => { rejectSwitch = reject; }));
    const opened = openCameraPreview(element, controller.signal, { getUserMedia }, {
      facing: "user", previous: { facing: "environment" },
    });
    controller.abort();
    rejectSwitch(new DOMException("No front camera", "NotFoundError"));

    await expect(opened).rejects.toMatchObject({ name: "NotFoundError" });
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(element.srcObject).toBeNull();
  });

  it("preserves a permission rejection instead of making another request", async () => {
    const { element, controller } = fixtures();
    const getUserMedia = vi.fn().mockRejectedValue(new DOMException("Denied", "NotAllowedError"));
    await expect(openCameraPreview(element, controller.signal, { getUserMedia }, {
      facing: "user", previous: { facing: "environment" },
    })).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(getUserMedia).toHaveBeenCalledOnce();
  });
});
