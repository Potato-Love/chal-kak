import { expect, it, vi } from "vitest";
import { getSupabaseBrowserClient } from "../src/lib/supabase/browser";
import { deleteOwnedReferenceImage } from "../src/features/reference/delete-owned-reference-image";

vi.mock("../src/lib/supabase/browser", () => ({ getSupabaseBrowserClient: vi.fn() }));

it.each([404, 200])("reconciles an ambiguous delete only when the original is gone (%s)", async status => {
  const original = { id: "original" };
  const failure = { message: "Storage request failed" };
  const info = vi.fn()
    .mockResolvedValueOnce({ data: original })
    .mockResolvedValueOnce(status === 404 ? { error: { statusCode: "404" } } : { data: original });
  const remove = vi.fn().mockResolvedValue({ error: failure });
  const rpc = vi.fn(() => ({ setHeader: vi.fn().mockResolvedValue({ error: null }) }));
  vi.mocked(getSupabaseBrowserClient).mockReturnValue({
    auth: { getSession: async () => ({ data: { session: { user: { id: "owner" }, access_token: "token" } } }) },
    storage: { from: () => ({ info, remove }) },
    rpc,
  } as unknown as ReturnType<typeof getSupabaseBrowserClient>);

  const deletion = deleteOwnedReferenceImage("owner", "capture-photos", "photo.jpg");
  if (status === 404) {
    await expect(deletion).resolves.toBeUndefined();
    expect(rpc).toHaveBeenLastCalledWith("reconcile_deleted_reference", expect.objectContaining({ p_object_id: original.id }));
  } else {
    await expect(deletion).rejects.toBe(failure);
    expect(rpc).toHaveBeenCalledTimes(1);
  }
});
