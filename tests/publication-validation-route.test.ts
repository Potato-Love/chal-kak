import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/references/validate-publication/route";
import type { PublicationImageResult } from "../src/lib/mediapipe/publication-browser.mjs";

const { detect, download, getUser, info, ownerRpc, publisherRpc, storageFrom } = vi.hoisted(() => ({
  detect: vi.fn(), download: vi.fn(), getUser: vi.fn(), info: vi.fn(),
  ownerRpc: vi.fn(), publisherRpc: vi.fn(), storageFrom: vi.fn(),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { getUser }, storage: { from: storageFrom }, rpc: ownerRpc }),
}));
vi.mock("../src/lib/supabase/server", () => ({
  getSupabaseServerClient: () => ({ rpc: publisherRpc }),
}));
vi.mock("../src/lib/mediapipe/publication-image-pose", () => ({
  detectPublicationImage: detect,
  InvalidPublicationImage: class extends Error {},
}));

const project = "https://example.supabase.co";
const owner = "authenticated-owner";
const name = "reference-1796313600000-00000000-0000-4000-8000-000000000000.jpg";
const sourcePath = `${owner}/${name}`;
const bytes = Uint8Array.of(0xff, 0xd8, 0xff, 0xc0);
const original = { id: "owned-object", version: "v1", etag: "etag1", size: bytes.length, contentType: "image/jpeg" };

const face = Array.from({ length: 478 }, () => ({ x: 0.50, y: 0.42 }));
face[33] = { x: 0.40, y: 0.36 };
face[263] = { x: 0.60, y: 0.36 };
face[234] = { x: 0.35, y: 0.43 };
face[454] = { x: 0.65, y: 0.43 };
face[10] = { x: 0.50, y: 0.27 };
face[152] = { x: 0.50, y: 0.56 };
const selfie: PublicationImageResult = {
  width: 400, height: 600, landmarks: [], worldLandmarks: [], faceLandmarks: [face], faceBlendshapes: [[]],
};

function request(action: string, token = "session-token") {
  const params = new URLSearchParams({ action, source: "import", name });
  return POST(new Request(`http://localhost/api/references/validate-publication?${params}`, {
    method: "POST",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  }));
}

function rpcResult(data: unknown, error: unknown = null) {
  return { abortSignal: vi.fn().mockResolvedValue({ data, error }) };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", project);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubEnv("NEXT_PUBLIC_CHALKAK_DEV_PUBLICATION", "1");
  vi.stubEnv("CHALKAK_DEV_PUBLICATION_PROJECT_URL", project);
  getUser.mockResolvedValue({ data: { user: { id: owner } }, error: null });
  info.mockResolvedValue({ data: original });
  download.mockResolvedValue({ data: new Blob([bytes], { type: "image/jpeg" }) });
  storageFrom.mockReturnValue({ info, download });
  detect.mockResolvedValue(selfie);
  ownerRpc.mockReturnValue(rpcResult(true));
  publisherRpc.mockImplementation(name => rpcResult(name === "get_reference_withdrawal_generation" ? 7 : "public-id"));
});
afterEach(() => vi.unstubAllEnvs());

describe("publication validation route", () => {
  it("evaluates and publishes an owned solo face without a valid body or eye target", async () => {
    expect(await (await request("validate")).json()).toMatchObject({ ok: true, code: "validated" });
    expect(publisherRpc).not.toHaveBeenCalled();

    const response = await request("publish");
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ ok: true, published: true });
    expect(storageFrom).toHaveBeenCalledWith("personal-references");
    expect(download).toHaveBeenCalledWith(sourcePath, { versionId: original.version }, {
      cache: "no-store", signal: expect.any(AbortSignal),
    });
    expect(detect).toHaveBeenCalledWith(bytes, expect.any(AbortSignal));
    expect(publisherRpc).toHaveBeenLastCalledWith("publish_validated_reference", {
      p_owner: owner, p_bucket: "personal-references", p_name: name,
      p_object_id: original.id, p_version: original.version, p_expected_generation: 7,
    });
  });

  it("rejects multiple faces and an unresolved required axis before publication", async () => {
    const clippedForehead = face.map((point, index) => index === 10 ? { ...point, y: -0.04 } : point);
    detect.mockResolvedValueOnce({ ...selfie, faceLandmarks: [face, face], faceBlendshapes: [[], []] })
      .mockResolvedValueOnce({ ...selfie, faceLandmarks: [clippedForehead] });
    expect((await request("publish")).status).toBe(422);
    expect((await request("publish")).status).toBe(422);
    expect(publisherRpc.mock.calls.map(([operation]) => operation)).toEqual([
      "get_reference_withdrawal_generation", "get_reference_withdrawal_generation",
    ]);
  });

  it("fails closed on changed bytes, model failure, or a withdrawal race", async () => {
    info.mockResolvedValueOnce({ data: original }).mockResolvedValueOnce({ data: { ...original, version: "v2" } });
    expect((await request("publish")).status).toBe(409);
    expect(publisherRpc).toHaveBeenCalledTimes(1);

    detect.mockRejectedValueOnce(new DOMException("Analysis timed out", "TimeoutError"));
    expect((await request("publish")).status).toBe(503);
    expect(publisherRpc).toHaveBeenCalledTimes(2);

    publisherRpc.mockReturnValueOnce(rpcResult(7)).mockReturnValueOnce(rpcResult(null, { code: "40001" }));
    expect((await request("publish")).status).toBe(409);
    expect(publisherRpc).toHaveBeenCalledTimes(4);
  });

  it("preserves authenticated ownership, the development gate and withdrawal without inference", async () => {
    expect((await request("publish", "")).status).toBe(401);
    expect(storageFrom).not.toHaveBeenCalled();
    vi.stubEnv("CHALKAK_DEV_PUBLICATION_PROJECT_URL", "https://another.supabase.co");
    expect((await request("publish")).status).toBe(403);
    expect(getUser).not.toHaveBeenCalled();
    vi.stubEnv("CHALKAK_DEV_PUBLICATION_PROJECT_URL", project);

    info.mockResolvedValueOnce({ data: null, error: { statusCode: "403" } });
    expect((await request("publish")).status).toBe(404);
    expect(info).toHaveBeenCalledWith(sourcePath);
    expect(download).not.toHaveBeenCalled();

    expect(await (await request("withdraw")).json()).toEqual({ ok: true, published: false });
    expect(ownerRpc).toHaveBeenCalledWith("withdraw_owned_reference", { p_bucket: "personal-references", p_name: name });
    expect(detect).not.toHaveBeenCalled();
    expect(publisherRpc).not.toHaveBeenCalled();
  });
});
