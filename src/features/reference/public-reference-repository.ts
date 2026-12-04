import { getSupabaseBrowserClient } from "../../lib/supabase/browser";
import type { ReferenceData } from "../../types/reference";
import { analyzeReferenceBlob, referenceAnalysisVersion, type ReferenceAnalysis } from "./reference-analysis";

export interface PublicReference {
  id: string;
  label: string;
  revision: string;
  cursor: string;
}

const pageSize = 8;
const analysisCacheLimit = 32;
const analysisCache = new Map<string, ReferenceData>();

export async function listPublicReferences(before: string | null, signal: AbortSignal) {
  const client = getSupabaseBrowserClient();
  if (!client) return { entries: [], hasMore: false };
  const { data, error } = await client.rpc("list_public_references", { p_before: before }).abortSignal(signal);
  if (error?.code === "PGRST202") return { entries: [], hasMore: false };
  if (error) throw error;
  const rows = (data ?? []) as PublicReference[];
  return { entries: rows.slice(0, pageSize), hasMore: rows.length > pageSize };
}

export function publicReferenceImageUrl(entry: PublicReference) {
  return `/api/references/${encodeURIComponent(entry.id)}?revision=${encodeURIComponent(entry.revision)}`;
}

export async function loadPublicReference(entry: PublicReference, signal: AbortSignal): Promise<ReferenceAnalysis> {
  // A displayed preview does not confer access. Check the current publication again when selecting it.
  const url = publicReferenceImageUrl(entry);
  const key = JSON.stringify([entry.id, entry.revision, referenceAnalysisVersion]);
  const response = await fetch(url, { cache: "no-store", signal });
  if (response.status === 404) return { ok: false, message: "더 이상 공개되지 않는 레퍼런스입니다." };
  if (!response.ok) return { ok: false, message: "공개 레퍼런스를 불러오지 못했습니다. 다시 시도해 주세요." };
  const result = await analyzeReferenceBlob(entry.id, await response.blob(), signal, analysisCache.get(key));
  if (!result.ok || signal.aborted) return result;
  const current = await fetch(url, { method: "HEAD", cache: "no-store", signal });
  if (current.status === 404) return { ok: false, message: "더 이상 공개되지 않는 레퍼런스입니다." };
  if (!current.ok) return { ok: false, message: "공개 상태를 확인하지 못했습니다. 다시 시도해 주세요." };
  signal.throwIfAborted();
  analysisCache.delete(key);
  analysisCache.set(key, result.reference);
  if (analysisCache.size > analysisCacheLimit) {
    const oldest = analysisCache.keys().next();
    if (!oldest.done) analysisCache.delete(oldest.value);
  }
  return result;
}
