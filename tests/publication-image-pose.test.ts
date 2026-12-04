import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { detectPublicationImage, InvalidPublicationImage } from "../src/lib/mediapipe/publication-image-pose";

const { browser, sandbox } = vi.hoisted(() => ({ browser: vi.fn(), sandbox: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../src/lib/mediapipe/publication-browser.mjs", () => ({ runPublicationBrowser: browser }));
vi.mock("../src/lib/mediapipe/publication-sandbox", () => ({ runPublicationSandbox: sandbox }));

// A bounded 100 × 100 JPEG frame header. The mocked runtime owns decoding.
const image = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 8, 8, 0, 100, 0, 100, 1]);
const result = {
  width: 100, height: 100, landmarks: [], worldLandmarks: [],
  faceLandmarks: [Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5 }))],
  faceBlendshapes: [[]],
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("CHALKAK_PUBLICATION_SANDBOX_SNAPSHOT", "");
  vi.stubEnv("CHALKAK_VALIDATION_CHROMIUM_PATH", "/mock/chromium");
  vi.stubEnv("VERCEL", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("publication image analysis", () => {
  it("forwards an independent face result without requiring a pose", async () => {
    browser.mockResolvedValue(result);
    await expect(detectPublicationImage(image, new AbortController().signal)).resolves.toEqual(result);
    expect(browser).toHaveBeenCalledWith(image, {
      executablePath: "/mock/chromium", timeout: 15_000, deadline: expect.any(AbortSignal),
    });
    expect(sandbox).not.toHaveBeenCalled();
  });

  it("fails closed on a model error and releases the validation slot", async () => {
    vi.stubEnv("CHALKAK_PUBLICATION_SANDBOX_SNAPSHOT", "snapshot");
    sandbox.mockResolvedValueOnce({ runtimeError: true }).mockResolvedValueOnce(result);
    const { signal } = new AbortController();
    await expect(detectPublicationImage(image, signal)).rejects.toThrow("Publication image model unavailable");
    await expect(detectPublicationImage(image, signal)).resolves.toEqual(result);
    expect(browser).not.toHaveBeenCalled();
  });

  it("rejects invalid or aborted input before opening a runtime", async () => {
    await expect(detectPublicationImage(Uint8Array.from([0xff, 0xd8]), new AbortController().signal))
      .rejects.toBeInstanceOf(InvalidPublicationImage);
    await expect(detectPublicationImage(image, AbortSignal.abort())).rejects.toThrow();
    expect(browser).not.toHaveBeenCalled();
    expect(sandbox).not.toHaveBeenCalled();
  });

  it("bounds concurrent jobs and releases the slot after in-flight cancellation", async () => {
    const request = new AbortController();
    browser.mockImplementationOnce((_image, { deadline }: { deadline: AbortSignal }) => new Promise((_, reject) => {
      deadline.addEventListener("abort", () => reject(deadline.reason), { once: true });
    })).mockResolvedValueOnce(result);
    const running = detectPublicationImage(image, request.signal);
    await expect(detectPublicationImage(image, new AbortController().signal)).rejects.toThrow("validator unavailable");

    request.abort(new DOMException("Analysis timed out", "TimeoutError"));
    await expect(running).rejects.toMatchObject({ name: "TimeoutError" });
    await expect(detectPublicationImage(image, new AbortController().signal)).resolves.toEqual(result);
  });
});
