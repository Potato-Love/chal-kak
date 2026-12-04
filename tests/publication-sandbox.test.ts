import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runPublicationSandbox } from "../src/lib/mediapipe/publication-sandbox";

vi.mock("server-only", () => ({}));
const { create } = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock("@vercel/sandbox", () => ({ Sandbox: { create } }));

const image = Buffer.from([0xff, 0xd8, 0xff]);
const session = {
  writeFiles: vi.fn(),
  runCommand: vi.fn(),
  readFile: vi.fn(),
};
const remove = vi.fn();
const pose = Array.from({ length: 33 }, () => ({ x: .5, y: .5, visibility: .9 }));
const face = Array.from({ length: 478 }, () => ({ x: .4, y: .5 }));
const eyes = [{ categoryName: "eyeBlinkLeft", score: .3 }, { categoryName: "eyeBlinkRight", score: .2 }];
const result = {
  width: 300, height: 400, landmarks: [pose], worldLandmarks: [pose],
  faceLandmarks: [face], faceBlendshapes: [eyes],
};

beforeEach(() => {
  vi.resetAllMocks();
  create.mockResolvedValue({ currentSession: () => session, delete: remove });
  remove.mockResolvedValue(undefined);
  session.runCommand.mockResolvedValue({ exitCode: 0 });
});

describe("publication sandbox", () => {
  it("passes one image to an ephemeral sandbox with no network or app credentials", async () => {
    session.readFile.mockResolvedValue(Readable.from([JSON.stringify(result)]));
    const signal = new AbortController().signal;
    await expect(runPublicationSandbox("snap_test", image, signal)).resolves.toEqual(result);
    expect(create).toHaveBeenCalledWith({
      source: { type: "snapshot", snapshotId: "snap_test" },
      persistent: false, networkPolicy: "deny-all", resources: { vcpus: 1 },
      timeout: 30_000, signal,
    });
    expect(session.writeFiles.mock.calls[0][0]).toEqual([
      { path: "publication-browser.mjs", content: expect.any(Buffer) },
      { path: "src/lib/mediapipe/face-region.mjs", content: expect.any(Buffer) },
      { path: "publication-input.jpg", content: image, mode: 0o600 },
      { path: "publication-job.mjs", content: expect.any(String) },
    ]);
    expect(session.runCommand.mock.calls[0][0].env).toEqual({
      PLAYWRIGHT_BROWSERS_PATH: "/vercel/sandbox/.cache/ms-playwright",
    });
    expect(remove).toHaveBeenCalledOnce();
  });

  it("rejects oversized and malformed output and deletes the sandbox", async () => {
    session.readFile.mockResolvedValueOnce(Readable.from([Buffer.alloc(112 * 1024 + 1)]));
    await expect(runPublicationSandbox("snap_test", image, new AbortController().signal))
      .rejects.toThrow("result too large");
    session.readFile.mockResolvedValueOnce(Readable.from(['{"width":300,"height":400,"landmarks":[[]]}']));
    await expect(runPublicationSandbox("snap_test", image, new AbortController().signal))
      .rejects.toThrow("Invalid publication sandbox result");
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it("passes through both faces so the shared policy can reject a group image", async () => {
    const group = { ...result, faceLandmarks: [face, face], faceBlendshapes: [eyes, eyes] };
    session.readFile.mockResolvedValue(Readable.from([JSON.stringify(group)]));
    await expect(runPublicationSandbox("snap_test", image, new AbortController().signal)).resolves.toEqual(group);
  });

  it("rejects a missing face payload or untrusted blink scores", async () => {
    const withoutFaces = { ...result, faceLandmarks: undefined };
    const invalid = { ...result, faceBlendshapes: [[{ categoryName: "eyeBlinkLeft", score: 2 }]] };
    session.readFile.mockResolvedValueOnce(Readable.from([JSON.stringify(withoutFaces)]))
      .mockResolvedValueOnce(Readable.from([JSON.stringify(invalid)]));
    for (let request = 0; request < 2; request++) {
      await expect(runPublicationSandbox("snap_test", image, new AbortController().signal))
        .rejects.toThrow("Invalid publication sandbox result");
    }
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it("cleans up after cancellation and preserves the failure", async () => {
    const request = new AbortController();
    session.writeFiles.mockImplementationOnce(async () => {
      request.abort();
      request.signal.throwIfAborted();
    });
    await expect(runPublicationSandbox("snap_test", image, request.signal)).rejects.toThrow();
    expect(session.runCommand).not.toHaveBeenCalled();
    expect(remove).toHaveBeenCalledOnce();
    expect(remove.mock.calls[0][0].signal.aborted).toBe(false);
  });
});
