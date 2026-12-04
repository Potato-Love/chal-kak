import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/account/delete/route";

const { getUser, signIn, revoke, rpc, remove, deleteUser } = vi.hoisted(() => ({
  getUser: vi.fn(),
  signIn: vi.fn(),
  revoke: vi.fn(),
  rpc: vi.fn(),
  remove: vi.fn(),
  deleteUser: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { signInWithPassword: signIn, signOut: revoke } }),
}));
vi.mock("../src/lib/supabase/server", () => ({
  getSupabaseServerClient: () => ({
    auth: { getUser, admin: { deleteUser } },
    rpc,
    storage: { from: (bucket: string) => ({ remove: (paths: string[]) => remove(bucket, paths) }) },
  }),
}));

const user = { id: "verified-owner", email: "owner@example.com" };
const objects = [{ bucket_id: "capture-photos", object_name: "verified-owner/photo.jpg" }];

function submit() {
  return POST(new Request("http://localhost/api/account/delete", {
    method: "POST",
    headers: { Authorization: "Bearer session-token", "Content-Type": "application/json" },
    body: JSON.stringify({ password: "test-password", userId: "ignored-other-owner" }),
  }));
}

describe("account deletion", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    getUser.mockResolvedValue({ data: { user }, error: null });
    signIn.mockResolvedValue({ data: { session: { user } }, error: null });
    revoke.mockResolvedValue({ error: null });
    rpc.mockResolvedValue({ data: [], error: null });
    remove.mockResolvedValue({ error: null });
    deleteUser.mockResolvedValue({ error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("requires a current session and verifies the password before starting deletion", async () => {
    getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 401 } });
    expect((await submit()).status).toBe(401);
    expect(signIn).not.toHaveBeenCalled();

    signIn.mockResolvedValueOnce({ data: { session: null }, error: { code: "invalid_credentials" } });
    expect((await submit()).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it("handles a concurrent completion and refuses Storage outside Chal-Kak", async () => {
    rpc.mockResolvedValueOnce({ error: { code: "P0002" } });
    expect((await submit()).status).toBe(200);

    rpc.mockResolvedValueOnce({ error: { code: "P0001" } });
    expect((await submit()).status).toBe(409);
    expect(remove).not.toHaveBeenCalled();
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it("resumes after Storage failure and deletes only the authenticated user after inventory is empty", async () => {
    rpc.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ data: objects, error: null });
    remove.mockResolvedValueOnce({ error: { message: "temporary failure" } });
    expect((await submit()).status).toBe(503);
    expect(deleteUser).not.toHaveBeenCalled();

    rpc.mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ data: objects, error: null });
    expect((await submit()).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("begin_account_deletion", { p_user: user.id });
    expect(remove).toHaveBeenCalledWith("capture-photos", ["verified-owner/photo.jpg"]);
    expect(deleteUser).toHaveBeenCalledExactlyOnceWith(user.id);
    expect(deleteUser.mock.invocationCallOrder[0]).toBeGreaterThan(rpc.mock.invocationCallOrder.at(-1)!);
  });
});
