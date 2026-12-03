import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  deleteLocalReference, getLocalReference, listLocalReferences, putLocalReference, updateLocalReferenceAnalysis,
} from "../src/lib/local-storage/reference-store";
import type { LocalReference } from "../src/types/reference";

function oldReference(): LocalReference {
  return {
    id: "local-photo",
    createdAt: 1,
    label: "내 사진",
    image: new Blob(["image"], { type: "image/jpeg" }),
    analysis: {
      id: "local-photo",
      analysisVersion: "old",
      pose: { frame: { width: 300, height: 400 }, landmarks: [] },
      composition: {
        centerX: 0.5, centerY: 0.5, width: 0.5, height: 0.5,
        bounds: { left: 0.25, right: 0.75, top: 0.25, bottom: 0.75 },
        margins: { left: 0.25, right: 0.25, top: 0.25, bottom: 0.25 },
      },
    },
  };
}

beforeEach(() => vi.stubGlobal("indexedDB", new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());

it("does not restore a reference deleted on a separate connection during reanalysis", async () => {
  await putLocalReference(oldReference());
  const [stale] = await listLocalReferences();
  await deleteLocalReference(stale.id);
  await expect(getLocalReference(stale.id)).resolves.toBeUndefined();

  const updated = await updateLocalReferenceAnalysis(stale.id, { ...stale.analysis, analysisVersion: "new" });
  expect(updated).toBe(false);
  expect(await listLocalReferences()).toEqual([]);
});

it("cannot recreate a record when a delete overlaps the analysis cache update", async () => {
  const entry = oldReference();
  await putLocalReference(entry);

  await Promise.all([
    updateLocalReferenceAnalysis(entry.id, { ...entry.analysis, analysisVersion: "new" }),
    deleteLocalReference(entry.id),
  ]);
  expect(await listLocalReferences()).toEqual([]);
});

it("updates the analysis of an existing reference while preserving the stored image and metadata", async () => {
  const entry = oldReference();
  const analysis = { ...entry.analysis, analysisVersion: "new" };
  await putLocalReference(entry);

  expect(await updateLocalReferenceAnalysis(entry.id, analysis)).toBe(true);
  const [stored] = await listLocalReferences();
  expect(stored).toMatchObject({ id: entry.id, label: entry.label, createdAt: entry.createdAt, analysis });
  expect(await stored.image.text()).toBe(await entry.image.text());
});
