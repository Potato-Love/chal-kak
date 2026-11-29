import { describe, expect, it, vi } from "vitest";
import { attachCameraPreview } from "../src/features/camera/camera-controller";

function fixtures() {
  const stop = vi.fn();
  const stream = { getTracks: () => [{ stop }] } as unknown as MediaStream;
  const video = { srcObject: null, play: vi.fn().mockResolvedValue(undefined) };
  const controller = new AbortController();
  return { stop, stream, video, controller, element: video as unknown as HTMLVideoElement };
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
});
