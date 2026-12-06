import { afterEach, describe, expect, it, vi } from "vitest";
import { canCapture, capturePhoto } from "../src/features/capture/capture-controller";
import { validateReference } from "../src/features/reference/reference-validator";
import { diagnoseCapture } from "../src/features/capture/post-capture-diagnosis";
import { getImageFaceLandmarker } from "../src/lib/mediapipe/face-landmarker";
import type { MatchSnapshot } from "../src/types/capture";
import type { Landmark, PoseData } from "../src/types/pose";
import type { ReferenceSelection } from "../src/types/reference";

vi.mock("../src/lib/mediapipe/face-landmarker", () => ({ getImageFaceLandmarker: vi.fn() }));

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

function camera(acceptFrame?: Parameters<typeof capturePhoto>[0]["acceptFrame"], pose?: PoseData, selected = selection) {
  const copy = vi.fn();
  const draw = vi.fn();
  const translate = vi.fn();
  const scale = vi.fn();
  const frame = { width: 0, height: 0, getContext: () => ({ drawImage: copy }) };
  const toBlob = vi.fn<(callback: BlobCallback, type: string, quality: number) => void>();
  const output = { width: 0, height: 0, toBlob, getContext: () => ({ drawImage: draw, translate, scale }) };
  const faceCrop = { width: 0, height: 0, getContext: () => ({ drawImage: vi.fn() }) };
  vi.stubGlobal("document", {
    createElement: vi.fn().mockReturnValueOnce(frame).mockReturnValueOnce(output).mockReturnValueOnce(faceCrop),
  });

  const video = { readyState: 2, videoWidth: 1600, videoHeight: 1200 } as HTMLVideoElement;
  const analyze = vi.fn(() => pose);
  const controller = new AbortController();
  const result = capturePhoto({ video, selection: selected, signal: controller.signal, capturedAtMs: 2000, analyze, acceptFrame });
  return { result, controller, frame, output, video, copy, draw, translate, scale, toBlob, analyze };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("manual capture", () => {
  it.each(["manual", "automatic"])("uses the frozen source orientation in the %s 3:4 JPEG", async method => {
    const { result, frame, output, video, copy, draw, translate, scale, toBlob, analyze } =
      camera(method === "automatic" ? () => true : undefined);
    expect(copy).toHaveBeenCalledWith(video, 0, 0);
    expect(analyze).toHaveBeenCalledWith(frame);
    expect(draw).toHaveBeenCalledWith(frame, 350, 0, 900, 1200, 0, 0, 900, 1200);
    expect(output).toMatchObject({ width: 900, height: 1200 });
    expect(translate).not.toHaveBeenCalled();
    expect(scale).not.toHaveBeenCalled();
    expect(toBlob.mock.calls[0].slice(1)).toEqual(["image/jpeg", 0.95]);
    const photo = new Blob(["jpeg"], { type: "image/jpeg" });
    toBlob.mock.calls[0][0](photo);
    await expect(result).resolves.toMatchObject({
      photo,
      snapshot: { referenceId: "sample", mode: "pose", capturedAtMs: 2000, status: "unavailable", mirrored: false },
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

  it("rejects a partial-reference shutter frame when a required wrist is outside the JPEG", async () => {
    const landmarks: Landmark[] = [];
    landmarks[11] = { x: 0.25, y: 0.5, visibility: 0.95 };
    landmarks[13] = { x: 0.5, y: 0.5, visibility: 0.95 };
    landmarks[15] = { x: 0.75, y: 0.5, visibility: 0.95 };
    const validated = validateReference("arm", "test", { width: 300, height: 400 }, [landmarks]);
    if (!validated.ok) throw new Error(validated.message);
    const source = { frame: { width: 1600, height: 1200 }, landmarks: [...landmarks] };
    source.landmarks[15] = { ...landmarks[15], x: 0.8 };
    const chosen = { ...selection, reference: validated.reference };
    const automatic = camera(match => match.autoShootMatch, source, chosen);
    await expect(automatic.result).resolves.toBeUndefined();
    expect(automatic.toBlob).not.toHaveBeenCalled();

    const manual = camera(undefined, source, chosen);
    manual.toBlob.mock.calls[0][0](new Blob(["jpeg"], { type: "image/jpeg" }));
    const result = await manual.result;
    expect(result?.snapshot).toMatchObject({ status: "unavailable", missingJoints: [15] });
    expect(result && diagnoseCapture(result.snapshot).pose).toBe("분석 불가");
  });

  function faceSelection() {
    const landmarks: Landmark[] = [];
    landmarks[0] = { x: 0.5, y: 0.5 };
    landmarks[2] = { x: 0.515, y: 0.47 };
    landmarks[5] = { x: 0.485, y: 0.47 };
    landmarks[7] = { x: 0.55, y: 0.5 };
    landmarks[8] = { x: 0.45, y: 0.5 };
    const pose = { frame: { width: 1600, height: 1200 }, landmarks };
    const reference = { ...selection.reference, pose, faceDirection: { yawProxy: 0.14, pitchProxy: 0.27, rollDegrees: 0 } };
    return { pose, selected: { ...selection, reference } };
  }

  it("uses one frozen-frame face inference for Review head direction and eyes", async () => {
    const { pose, selected } = faceSelection();
    const landmarks: Landmark[] = [];
    landmarks[1] = { x: 0.50, y: 0.55 };
    landmarks[33] = { x: 0.37, y: 0.40 };
    landmarks[263] = { x: 0.63, y: 0.40 };
    landmarks[234] = { x: 0.26, y: 0.55 };
    landmarks[454] = { x: 0.74, y: 0.55 };
    landmarks[10] = { x: 0.50, y: 0.24 };
    landmarks[152] = { x: 0.50, y: 0.79 };
    const detect = vi.fn(() => ({
      faceLandmarks: [landmarks],
      faceBlendshapes: [{ categories: [
        { categoryName: "eyeBlinkLeft", score: 0.10 },
        { categoryName: "eyeBlinkRight", score: 0.15 },
      ] }],
    }));
    vi.mocked(getImageFaceLandmarker).mockResolvedValue({ detect } as unknown as Awaited<ReturnType<typeof getImageFaceLandmarker>>);
    const { result, toBlob } = camera(undefined, pose, selected);
    toBlob.mock.calls[0][0](new Blob(["jpeg"], { type: "image/jpeg" }));

    const captured = await result;
    expect(detect).toHaveBeenCalledTimes(1);
    expect(captured?.snapshot.diagnostics).toMatchObject({ head: "not-matched", eyes: "open" });
    expect(diagnoseCapture(captured!.snapshot).details).toContainEqual({ label: "고개 방향", result: "차이 있음" });
  });

  it("uses Pose for Review head direction when the face model fails", async () => {
    const { pose, selected } = faceSelection();
    vi.mocked(getImageFaceLandmarker).mockRejectedValue(new Error("model unavailable"));
    const { result, toBlob } = camera(undefined, pose, selected);
    toBlob.mock.calls[0][0](new Blob(["jpeg"], { type: "image/jpeg" }));
    await expect(result).resolves.toMatchObject({
      snapshot: { diagnostics: { head: "matched", eyes: "unavailable" } },
    });
  });
});

describe("review diagnosis", () => {
  const snapshot: MatchSnapshot = {
    referenceId: "sample",
    mode: "full-composition",
    capturedAtMs: 2000,
    status: "not-matched",
    pose: { status: "available", result: { matched: false, jointErrors: { leftElbow: 26 } } },
    composition: {
      status: "available",
      result: { matched: false, positionError: 0.07, sizeError: 0.1, edgeErrors: { left: 0, right: 0.065, top: 0, bottom: 0.10 } },
    },
  };

  it("uses recorded results, applying the larger normalized error as its only tip", () => {
    expect(diagnoseCapture(snapshot)).toEqual({
      pose: "대체로 일치", composition: "보정 필요", tip: "인물의 아래쪽 경계를 목표 프레임에 맞춰 보세요.",
    });
  });

  it.each([
    ["left", "왼쪽", "오른쪽"],
    ["right", "오른쪽", "왼쪽"],
    ["top", "위쪽", "위쪽"],
    ["bottom", "아래쪽", "아래쪽"],
  ])("maps the %s composition edge to the saved JPEG orientation", (edge, original, mirrored) => {
    const composition = {
      status: "available" as const,
      result: { matched: false, positionError: 0.10, sizeError: 0, edgeErrors: { left: 0, right: 0, top: 0, bottom: 0, [edge]: 0.1 } },
    };
    const before = diagnoseCapture({ ...snapshot, composition });
    const reflected = diagnoseCapture({ ...snapshot, composition, mirrored: true });
    expect(before.tip).toContain(original);
    expect(reflected).toEqual({ ...before, tip: before.tip?.replace(original, mirrored) });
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
    })).toEqual({ pose: "분석 불가", composition: "분석 불가", tip: expect.stringContaining("비교할 부위") });
  });
});


it("rejects paused and ended video even when a frame is still available", () => {
  const video = { readyState: 2, videoWidth: 300, videoHeight: 400, paused: false, ended: false };
  expect(canCapture(video as HTMLVideoElement)).toBe(true);
  expect(canCapture({ ...video, paused: true } as HTMLVideoElement)).toBe(false);
  expect(canCapture({ ...video, ended: true } as HTMLVideoElement)).toBe(false);
});
