import type { ReferenceRelation, ReferenceRelationTarget } from "../../types/reference";

const storeName = "relations";

function openRelations() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("chal-kak-guest-reference-relations", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: "key" });
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Guest reference relation storage is busy"));
    request.onsuccess = () => resolve(request.result);
  });
}

async function transaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await openRelations();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const request = operation(tx.objectStore(storeName));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? new Error("Guest reference relation transaction aborted"));
    });
  } finally {
    db.close();
  }
}

export function readGuestReferenceRelations(): Promise<ReferenceRelation[]> {
  return transaction("readonly", store => store.getAll());
}

export function getGuestReferenceRelation(key: string): Promise<ReferenceRelation | undefined> {
  return transaction("readonly", store => store.get(key));
}

export async function updateGuestReferenceRelation(
  target: ReferenceRelationTarget,
  update: (current: ReferenceRelation | undefined) => ReferenceRelation | undefined,
) {
  await transaction("readwrite", store => {
    const request: IDBRequest<ReferenceRelation | undefined> = store.get(target.key);
    request.onsuccess = () => {
      const current = request.result;
      const next = update(current);
      if (next === current) return;
      if (!next || (next.bookmarkedAt === undefined && next.lastUsedAt === undefined)) store.delete(target.key);
      else store.put(next);
    };
    return request;
  });
}
