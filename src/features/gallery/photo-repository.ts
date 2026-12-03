import { getSupabaseBrowserClient } from "../../lib/supabase/browser";
import type { CaptureResult } from "../../types/capture";
import { deleteOwnedReferenceImage } from "../reference/delete-owned-reference-image";

const pageSize = 8;
const captureNames = new WeakMap<Blob, string>();

export interface GalleryPhoto {
  id?: string;
  name: string;
  createdAt: string | null;
}

function photosBucket() {
  const client = getSupabaseBrowserClient();
  if (!client) throw new Error("Photo storage is unavailable");
  return client.storage.from("capture-photos");
}

export async function saveCapturePhoto(ownerId: string, result: CaptureResult) {
  let name = captureNames.get(result.photo);
  if (!name) {
    name = `photo-${result.snapshot.capturedAtMs}-${crypto.randomUUID()}.jpg`;
    captureNames.set(result.photo, name);
  }
  const path = `${ownerId}/${name}`;
  const bucket = photosBucket();
  const { error } = await bucket.upload(path, result.photo, {
    contentType: "image/jpeg",
    cacheControl: "0",
    upsert: false,
  });
  if (error) {
    // A retry after an interrupted response may find that the same photo was already stored.
    try {
      if ((await bucket.exists(path)).data) return;
    } catch {
      // Report the original upload error.
    }
    throw error;
  }
}

export async function listPhotos(ownerId: string, page: number, signal: AbortSignal) {
  const { data, error } = await photosBucket().list(ownerId, {
    limit: pageSize + 1,
    offset: page * pageSize,
    sortBy: { column: "name", order: "desc" },
  }, { signal });
  if (error) throw error;
  return {
    photos: data.slice(0, pageSize)
      .filter(file => file.id)
      .map(file => ({ id: file.id ?? undefined, name: file.name, createdAt: file.created_at })),
    hasMore: data.length > pageSize,
  };
}

export async function downloadPhoto(ownerId: string, name: string, signal: AbortSignal) {
  const { data, error } = await photosBucket().download(`${ownerId}/${name}`, {}, { signal, cache: "no-store" });
  if (error) throw error;
  return data;
}

export async function deletePhoto(ownerId: string, name: string) {
  await deleteOwnedReferenceImage(ownerId, "capture-photos", name);
}
