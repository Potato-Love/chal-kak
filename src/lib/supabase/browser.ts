import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();

export const isSupabaseConfigured = (() => {
  if (!url || !publishableKey?.startsWith("sb_publishable_")) return false;
  try {
    const origin = new URL(url);
    return origin.protocol === "https:" ||
      (origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname));
  } catch {
    return false;
  }
})();

let browserClient: SupabaseClient | undefined;

export function getSupabaseBrowserClient() {
  if (typeof window === "undefined" || !isSupabaseConfigured || !url || !publishableKey) return;
  browserClient ??= createClient(url, publishableKey, {
    auth: { detectSessionInUrl: false },
  });
  return browserClient;
}

export async function requestSupabaseSignup(email: string, password: string) {
  if (typeof window === "undefined" || !isSupabaseConfigured || !url || !publishableKey) return;
  const client = createClient(url, publishableKey, {
    auth: {
      detectSessionInUrl: false,
      persistSession: false,
      autoRefreshToken: false,
      storageKey: `chalkak-signup-${crypto.randomUUID()}`,
    },
  });
  try {
    return await client.auth.signUp({ email, password });
  } finally {
    await client.auth.dispose();
  }
}
