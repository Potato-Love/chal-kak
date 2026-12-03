import { getSupabaseBrowserClient } from "../../lib/supabase/browser";
import type { LocalReference } from "../../types/reference";
import { deleteOwnedReferenceImage } from "./delete-owned-reference-image";

export interface AccountReference {
  object_id: string;
  name: string;
  label: string;
}

const pageSize = 8;

function client() {
  const supabase = getSupabaseBrowserClient();
  if (!supabase) throw new Error("Account references are unavailable");
  return supabase;
}

function bucket() {
  return client().storage.from("personal-references");
}

export async function listAccountReferences(before: string | null, signal: AbortSignal) {
  const { data, error } = await client().rpc("list_personal_references", { p_before: before }).abortSignal(signal);
  if (error) throw error;
  const entries = (data ?? []) as AccountReference[];
  return { entries: entries.slice(0, pageSize), hasMore: entries.length > pageSize };
}

export async function uploadAccountReference(ownerId: string, entry: LocalReference) {
  const path = `${ownerId}/reference-${entry.createdAt}-${entry.id}.jpg`;
  const storage = bucket();
  const { error } = await storage.upload(path, entry.image, {
    contentType: "image/jpeg", cacheControl: "0", upsert: false,
    metadata: { label: entry.label },
  });
  if (!error) return;
  try {
    if ((await storage.exists(path)).data) return;
  } catch {
    // If the upload did not succeed, surface the original error.
  }
  throw error;
}

export async function downloadAccountReference(ownerId: string, name: string, signal: AbortSignal) {
  const { data, error } = await bucket().download(`${ownerId}/${name}`, {}, { signal, cache: "no-store" });
  if (error) throw error;
  return data;
}

export async function deleteAccountReference(ownerId: string, name: string) {
  await deleteOwnedReferenceImage(ownerId, "personal-references", name);
}
