import { getSupabaseBrowserClient } from "../../lib/supabase/browser";
import { isShareToken } from "./share-token";

function browserClient() {
  const client = getSupabaseBrowserClient();
  if (!client) throw new Error("Sharing is unavailable");
  return client;
}

export async function getPhotoShare(name: string, signal: AbortSignal) {
  const { data, error } = await browserClient().rpc("get_capture_photo_share", { p_name: name }).abortSignal(signal);
  if (error) throw error;
  return typeof data === "string" ? data : null;
}

export async function createPhotoShare(name: string) {
  const { data, error } = await browserClient().rpc("create_capture_photo_share", { p_name: name }).single();
  if (error) throw error;
  const share = data as { token?: unknown; expires_at?: unknown } | null;
  if (!share || typeof share.token !== "string" || !isShareToken(share.token) || typeof share.expires_at !== "string") {
    throw new Error("Unexpected share response");
  }
  return {
    url: new URL(`/share/${share.token}`, window.location.origin).href,
    expiresAt: share.expires_at,
  };
}

export async function revokePhotoShare(name: string) {
  const { error } = await browserClient().rpc("revoke_capture_photo_share", { p_name: name });
  if (error) throw error;
}
