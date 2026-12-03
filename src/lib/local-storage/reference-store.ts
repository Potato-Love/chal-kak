import type { LocalReference, ReferenceData } from "../../types/reference";

const storeName = "references";

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("chal-kak-references", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: "id" });
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Reference storage is busy"));
    request.onsuccess = () => resolve(request.result);
  });
}

async function transaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const request = operation(tx.objectStore(storeName));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error ?? new Error("Reference transaction aborted"));
    });
  } finally {
    db.close();
  }
}

export async function listLocalReferences(): Promise<LocalReference[]> {
  const records = await transaction("readonly", store => store.getAll());
  return records.sort((a: LocalReference, b: LocalReference) => b.createdAt - a.createdAt);
}

export function putLocalReference(reference: LocalReference) {
  return transaction("readwrite", store => store.put(reference));
}

export function getLocalReference(id: string): Promise<LocalReference | undefined> {
  return transaction("readonly", store => store.get(id));
}

export async function updateLocalReferenceAnalysis(id: string, analysis: ReferenceData) {
  const existing = await transaction("readwrite", store => {
    const request: IDBRequest<LocalReference | undefined> = store.get(id);
    request.onsuccess = () => {
      const record = request.result;
      // Read and update in one transaction so another tab's deletion is never undone.
      if (record) store.put({ ...record, analysis });
    };
    return request;
  });
  return !!existing;
}

export function deleteLocalReference(id: string) {
  return transaction("readwrite", store => store.delete(id));
}
