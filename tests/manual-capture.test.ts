import { afterEach, describe, expect, it, vi } from "vitest";
import { capturePhoto } from "../src/features/capture/capture-controller";
import { diagnoseCapture } from "../src/features/capture/post-capture-diagnosis";
import type { MatchSnapshot } from "../src/types/capture";
import type { ReferenceSelection } from "../src/types/reference";

const bounds = { left: 0.3, right: 0.7, top: 0.1, bottom: 0.9 };
const selection: ReferenceSelection = {
  reference: {
    id: "sample",
    analysisVersion: "test",
    pose: { frame: { width: 300, height: 400 }, landmarks: [] },
    composition: { bounds, centerX: 0.5, centerY: 0.5, width: 0.4, height: 0.8, margins: bounds },
  },
  mode: "pose",
  selectedAtMs: 1000,
};

function camera(acceptFrame?: Parameters<typeof capturePhoto>[0]["acceptFrame"]) {
  const copy = vi.fn();
  const draw = vi.fn();
  const translate = vi.fn();
  const scale = vi.fn();
  const frame = { width: 0, height: 0, getContext: () => ({ drawImage: copy }) };
  const toBlob = vi.fn<(callback: BlobCallback, type: string, quality: number) => void>();
  const output = { width: 0, height: 0, toBlob, getContext: () => ({ drawImage: draw, translate, scale }) };
  vi.stubGlobal("document", { createElement: vi.fn().mockReturnValueOnce(frame).mockReturnValueOnce(output) });

  const video = { readyState: 2, videoWidth: 1600, videoHeight: 1200 } as HTMLVideoElement;
  const analyze = vi.fn(() => undefined);
  const controller = new AbortController();
  const result = capturePhoto({ video, selection, mirror: true, signal: controller.signal, capturedAtMs: 2000, analyze, acceptFrame });
  return { result, controller, frame, output, video, copy, draw, translate, scale, toBlob, analyze };
}

afterEach(() => vi.unstubAllGlobals());

describe("manual capture", () => {
  it("analyzes the frozen source used by the mirrored 3:4 JPEG, even if the pose is unavailable", async () => {
    const { result, frame, output, video, copy, draw, translate, scale, toBlob, analyze } = camera();
    expect(copy).toHaveBeenCalledWith(video, 0, 0);
    expect(analyze).toHaveBeenCalledWith(frame);
    expect(draw).toHaveBeenCalledWith(frame, 350, 0, 900, 1200, 0, 0, 900, 1200);
    expect(output).toMatchObject({ width: 900, height: 1200 });
    expect(translate).toHaveBeenCalledWith(900, 0);
    expect(scale).toHaveBeenCalledWith(-1, 1);
    expect(toBlob.mock.calls[0].slice(1)).toEqual(["image/jpeg", 0.95]);
    const photo = new Blob(["jpeg"], { type: "image/jpeg" });
    toBlob.mock.calls[0][0](photo);
    await expect(result).resolves.toMatchObject({
      photo,
      snapshot: { referenceId: "sample", mode: "pose", capturedAtMs: 2000, status: "unavailable" },
    });
  });

  it("discards an image that finishes encoding after leaving Camera", async () => {
    const { result, controller, toBlob } = camera();
    controller.abort();
    toBlob.mock.calls[0][0](new Blob(["jpeg"], { type: "image/jpeg" }));
    await expect(result).resolves.toBeUndefined();
  });

  it("rejects a failed JPEG encoding so the user can retry", async () => {
    const { result, toBlob } = camera();
    toBlob.mock.calls[0][0](null);
    await expect(result).rejects.toThrow("JPEG encoding failed");
  });

  it("skips automatic capture when the actual shutter frame fails the final check", async () => {
    const acceptFrame = vi.fn(() => false);
    const { result, toBlob } = camera(acceptFrame);
    await expect(result).resolves.toBeUndefined();
    expect(acceptFrame).toHaveBeenCalledWith(expect.objectContaining({ status: "unavailable" }), undefined);
    expect(toBlob).not.toHaveBeenCalled();
  });
});

describe("review diagnosis", () => {
  const snapshot: MatchSnapshot = {
    referenceId: "sample",
    mode: "full-composition",
    capturedAtMs: 2000,
    status: "not-matched",
    pose: { status: "available", result: { matched: false, jointErrors: { leftHip: 16 } } },
    composition: {
      status: "available",
      result: { matched: false, positionError: 0.07, sizeError: 0.1, edgeErrors: { left: 0, right: 0.065, top: 0, bottom: 0.08 } },
    },
  };

  it("uses recorded results, applying the larger normalized error as its only tip", () => {
    expect(diagnoseCapture(snapshot)).toEqual({
      pose: "대체로 일치", composition: "보정 필요", tip: "인물의 아래쪽 경계를 목표 프레임에 맞춰 보세요.",
    });
  });

  it("retains hard matches and excludes composition in pose mode", () => {
    expect(diagnoseCapture({
      ...snapshot,
      mode: "pose",
      status: "matched",
      pose: { status: "available", result: { matched: true, jointErrors: { leftHip: 10 } } },
    })).toEqual({ pose: "일치", composition: undefined, tip: undefined });
  });

  it("keeps unavailable results distinct from a mismatch", () => {
    expect(diagnoseCapture({
      ...snapshot, status: "unavailable", pose: { status: "unavailable" }, composition: { status: "unavailable" },
    })).toEqual({ pose: "분석 불가", composition: "분석 불가", tip: undefined });
  });
});
