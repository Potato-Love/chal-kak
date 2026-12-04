import { afterEach, expect, it, vi } from "vitest";
import { analyzeReferenceBlob, referenceAnalysisVersion } from "../src/features/reference/reference-analysis";
import { loadPublicReference } from "../src/features/reference/public-reference-repository";
import type { ReferenceData } from "../src/types/reference";

vi.mock("../src/features/reference/reference-analysis", () => ({
  analyzeReferenceBlob: vi.fn(),
  referenceAnalysisVersion: "test",
}));

afterEach(() => vi.unstubAllGlobals());

it("reuses analysis for the same revision while rechecking public access", async () => {
  const image = new Blob(["image"]);
  const fetchImage = vi.fn(async (_url: string, options?: RequestInit) =>
    options?.method === "HEAD" ? new Response(null) : new Response(image));
  vi.stubGlobal("fetch", fetchImage);
  const reference = { id: "public-reference", analysisVersion: referenceAnalysisVersion } as ReferenceData;
  vi.mocked(analyzeReferenceBlob).mockResolvedValue({ ok: true, reference });
  const entry = { id: reference.id, revision: "first", cursor: "", label: "" };
  const signal = new AbortController().signal;

  await loadPublicReference(entry, signal);
  await loadPublicReference(entry, signal);
  expect(analyzeReferenceBlob).toHaveBeenNthCalledWith(2, entry.id, expect.any(Blob), signal, reference);
  expect(fetchImage).toHaveBeenNthCalledWith(4, expect.any(String), expect.objectContaining({ method: "HEAD" }));

  await loadPublicReference({ ...entry, revision: "second" }, signal);
  expect(analyzeReferenceBlob).toHaveBeenNthCalledWith(3, entry.id, expect.any(Blob), signal, undefined);

  fetchImage.mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(loadPublicReference(entry, signal)).resolves.toMatchObject({ ok: false });
  expect(analyzeReferenceBlob).toHaveBeenCalledTimes(3);
});
