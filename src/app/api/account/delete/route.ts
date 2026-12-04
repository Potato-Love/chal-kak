import { createClient } from "@supabase/supabase-js";
import { getSupabaseServerClient } from "../../../../lib/supabase/server";

export const maxDuration = 60;

function reply(status: number, code?: string) {
  return Response.json({ ok: status === 200, code }, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

export async function POST(request: Request) {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!token) return reply(401, "unauthorized");

  const body = await request.json().catch(() => null);
  if (typeof body?.password !== "string" || !body.password || body.password.length > 4096) {
    return reply(400, "invalid_request");
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  const signal = AbortSignal.timeout(50_000);
  const service = getSupabaseServerClient(signal);
  if (!service || !url || !key?.startsWith("sb_publishable_")) return reply(503, "deletion_failed");

  try {
    const { data: { user }, error: authError } = await service.auth.getUser(token);
    if (authError?.status && authError.status >= 500) return reply(503, "deletion_failed");
    if (authError || !user?.email) return reply(401, "unauthorized");

    const reauth = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: (input, init) => fetch(input, { ...init, signal }) },
    });
    const { data, error } = await reauth.auth.signInWithPassword({ email: user.email, password: body.password });
    if (error?.status === 429) return reply(429, "rate_limited");
    if (error?.code === "invalid_credentials") return reply(403, "invalid_password");
    if (error || !data.session || data.session.user.id !== user.id) return reply(503, "deletion_failed");

    const { error: revokeError } = await reauth.auth.signOut({ scope: "local" });
    if (revokeError) return reply(503, "deletion_failed");

    const args = { p_user: user.id };
    const { error: beginError } = await service.rpc("begin_account_deletion", args);
    if (beginError?.code === "P0002") return reply(200);
    if (beginError?.code === "P0001") return reply(409, "storage_scope_conflict");
    if (beginError) return reply(503, "deletion_failed");

    // Re-read the first batch after every removal so retries never depend on a client cursor.
    let previousBatch: string | undefined;
    for (;;) {
      signal.throwIfAborted();
      const { data: objects, error: listError } = await service.rpc("list_account_deletion_objects", args);
      if (listError || !Array.isArray(objects)) return reply(503, "deletion_failed");
      if (objects.length === 0) break;
      const batch = JSON.stringify(objects);
      if (batch === previousBatch) return reply(503, "deletion_failed");
      previousBatch = batch;

      const byBucket = new Map<string, string[]>();
      for (const { bucket_id, object_name } of objects as { bucket_id: string; object_name: string }[]) {
        const paths = byBucket.get(bucket_id) ?? [];
        paths.push(object_name);
        byBucket.set(bucket_id, paths);
      }
      for (const [bucket, paths] of byBucket) {
        const { error: removeError } = await service.storage.from(bucket).remove(paths);
        if (removeError) return reply(503, "deletion_failed");
      }
    }

    const { error: deleteError } = await service.auth.admin.deleteUser(user.id);
    if (deleteError && deleteError.code !== "user_not_found") return reply(503, "deletion_failed");
    return reply(200);
  } catch {
    return reply(503, "deletion_failed");
  }
}
