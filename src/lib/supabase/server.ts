import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let serverClient: SupabaseClient | undefined;

function serverConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const secret = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!url || !secret?.startsWith("sb_secret_")) return;
  return { url, secret };
}

export function getSupabaseServerClient(signal?: AbortSignal) {
  const config = serverConfig();
  if (!config) return;

  const create = () => createClient(config.url, config.secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(signal && { global: { fetch: (input, init) => fetch(input, { ...init, signal }) } }),
  });
  if (signal) return create();
  serverClient ??= create();
  return serverClient;
}
