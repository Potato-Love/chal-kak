import { getGuestReferenceRelation, readGuestReferenceRelations, updateGuestReferenceRelation } from "../../lib/local-storage/guest-reference-relations";
import { getLocalReference } from "../../lib/local-storage/reference-store";
import { getSupabaseBrowserClient } from "../../lib/supabase/browser";
import type { ReferenceRelation, ReferenceRelationTarget } from "../../types/reference";
import { defaultReferences } from "./default-references";
import { publicReferenceImageUrl } from "./public-reference-repository";

type AccountRelation = {
  key: string;
  revision: string | null;
  label: string;
  bookmarked_at: string | null;
  last_used_at: string | null;
  source_bucket?: ReferenceRelation["sourceBucket"] | null;
  object_name?: string | null;
  alias_key?: string | null;
  alias_revision?: string | null;
};

async function accountClient(ownerId: string) {
  const client = getSupabaseBrowserClient();
  const session = (await client?.auth.getSession())?.data.session;
  if (!client || session?.user.id !== ownerId) throw new Error("Reference relation account changed");
  return { client, authorization: `Bearer ${session.access_token}` };
}

async function guestAccess(target: ReferenceRelationTarget, signal?: AbortSignal): Promise<"allowed" | "missing" | "unavailable"> {
  if (target.key.startsWith("builtin:")) {
    return defaultReferences.some(entry => entry.id === target.key.slice(8)) ? "allowed" : "missing";
  }
  try {
    if (target.key.startsWith("local:")) {
      return await getLocalReference(target.key.slice(6)) ? "allowed" : "missing";
    }
    if (!target.key.startsWith("public:") || !target.revision) return "missing";
    const id = target.key.slice(7);
    const url = publicReferenceImageUrl({ id, revision: target.revision, label: target.label, cursor: id });
    const timeout = AbortSignal.timeout(5000);
    const response = await fetch(url, {
      method: "HEAD", cache: "no-store", signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    return response.ok ? "allowed" : response.status === 404 ? "missing" : "unavailable";
  } catch {
    return "unavailable";
  }
}

async function pruneGuestRelation(target: ReferenceRelationTarget) {
  await updateGuestReferenceRelation(target, current => current?.revision === target.revision ? undefined : current);
}

const relationPageSize = 12;

export async function listReferenceRelationPage(ownerId?: string, offset = 0, signal?: AbortSignal, fromStart = false) {
  if (ownerId) {
    const { client, authorization } = await accountClient(ownerId);
    const query = client.rpc("list_saved_reference_relations")
      .setHeader("Authorization", authorization).range(fromStart ? 0 : offset, offset + relationPageSize);
    const { data, error } = await (signal ? query.abortSignal(signal) : query);
    if (error) throw error;
    const rows = (data ?? []) as AccountRelation[];
    const visibleCount = (fromStart ? offset : 0) + relationPageSize;
    return {
      items: rows.slice(0, visibleCount).map(row => ({
        key: row.key,
        revision: row.revision ?? undefined,
        label: row.label,
        bookmarkedAt: row.bookmarked_at ? Date.parse(row.bookmarked_at) : undefined,
        lastUsedAt: row.last_used_at ? Date.parse(row.last_used_at) : undefined,
        sourceBucket: row.source_bucket ?? undefined,
        objectName: row.object_name ?? undefined,
        aliasKey: row.alias_key ?? undefined,
        aliasRevision: row.alias_revision ?? undefined,
      })),
      next: rows.length > visibleCount ? offset + relationPageSize : undefined,
    };
  }

  const records = (await readGuestReferenceRelations()).sort((a, b) =>
    Math.max(b.bookmarkedAt ?? 0, b.lastUsedAt ?? 0) - Math.max(a.bookmarkedAt ?? 0, a.lastUsedAt ?? 0));
  const page = records.slice(fromStart ? 0 : offset, offset + relationPageSize);
  signal?.throwIfAborted();
  const access = await Promise.all(page.map(record => guestAccess(record, signal)));
  signal?.throwIfAborted();
  await Promise.all(page.map((record, i) => access[i] === "missing" ? pruneGuestRelation(record) : undefined));
  const remainingOffset = (fromStart ? 0 : offset) + access.filter(value => value !== "missing").length;
  return {
    items: page.filter((_, i) => access[i] === "allowed"),
    next: records.length > offset + relationPageSize ? remainingOffset : undefined,
  };
}

export async function listReferenceRelations(ownerId?: string): Promise<ReferenceRelation[]> {
  const items = new Map<string, ReferenceRelation>();
  let offset: number | undefined = 0;
  while (offset !== undefined) {
    const page = await listReferenceRelationPage(ownerId, offset);
    for (const item of page.items) items.set(item.key, item);
    offset = page.next;
  }
  return [...items.values()];
}

async function updateCheckedGuestRelation(
  target: ReferenceRelationTarget,
  update: (entry: ReferenceRelation) => ReferenceRelation,
) {
  const before = await getGuestReferenceRelation(target.key);
  const access = await guestAccess(target);
  if (access === "missing") await pruneGuestRelation(target);
  if (access !== "allowed") throw new Error("Reference is unavailable");

  let updated = false;
  await updateGuestReferenceRelation(target, current => {
    // Never replace a relation created for a newer publication while this request was checking access.
    if (current && current.revision !== target.revision && current.revision !== before?.revision) return current;
    updated = true;
    return update(current?.revision === target.revision ? { ...current, ...target } : target);
  });
  if (!updated) throw new Error("Reference publication changed");
}

export async function setReferenceBookmark(target: ReferenceRelationTarget, saved: boolean, ownerId?: string) {
  if (ownerId) {
    const { client, authorization } = await accountClient(ownerId);
    const { error } = await client.rpc("set_reference_bookmark", {
      p_key: target.key, p_revision: target.revision ?? null, p_saved: saved,
    }).setHeader("Authorization", authorization);
    if (error) throw error;
    return;
  }
  await updateCheckedGuestRelation(target, current => ({ ...current, bookmarkedAt: saved ? Date.now() : undefined }));
}

export async function recordReferenceUsage(target: ReferenceRelationTarget, usedAtMs: number, ownerId?: string) {
  if (ownerId) {
    const { client, authorization } = await accountClient(ownerId);
    const { error } = await client.rpc("record_reference_usage", {
      p_key: target.key, p_revision: target.revision ?? null, p_used_at: new Date(usedAtMs).toISOString(),
    }).setHeader("Authorization", authorization);
    if (error) throw error;
    return;
  }
  await updateCheckedGuestRelation(target, current => ({ ...current, lastUsedAt: Math.max(current.lastUsedAt ?? 0, usedAtMs) }));
}
