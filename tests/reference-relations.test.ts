import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  listReferenceRelationPage, listReferenceRelations, recordReferenceUsage, setReferenceBookmark,
} from "../src/features/reference/reference-relations";
import { readGuestReferenceRelations, updateGuestReferenceRelation } from "../src/lib/local-storage/guest-reference-relations";

const builtin = { key: "builtin:pose-practice", label: "전신 연습 사진" };
const publicPhoto = {
  key: "public:411bb0e0-9fd3-4240-a1e1-70dceccf5214",
  revision: "ac058cfc-6ee2-4e4d-91fe-a2eec7fa5ef8",
  label: "공개 사진",
};

beforeEach(() => vi.stubGlobal("indexedDB", new IDBFactory()));
afterEach(() => vi.unstubAllGlobals());

it("merges concurrent bookmark and usage without duplicating the guest reference", async () => {
  await Promise.all([
    setReferenceBookmark(builtin, true),
    recordReferenceUsage(builtin, 20),
    recordReferenceUsage(builtin, 10),
  ]);
  const records = await listReferenceRelations();
  expect(records).toEqual([{ ...builtin, bookmarkedAt: expect.any(Number), lastUsedAt: 20 }]);

  await setReferenceBookmark(builtin, false);
  expect(await listReferenceRelations()).toEqual([{ ...builtin, bookmarkedAt: undefined, lastUsedAt: 20 }]);
});

it("hides a guest public relation on temporary failure and removes it only after revocation is confirmed", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 200 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetch);
  await setReferenceBookmark(publicPhoto, true);

  expect(await listReferenceRelations()).toEqual([]);
  expect(await readGuestReferenceRelations()).toHaveLength(1);
  expect(await listReferenceRelations()).toEqual([]);
  expect(await readGuestReferenceRelations()).toEqual([]);
  expect(fetch).toHaveBeenCalledWith(
    "/api/references/411bb0e0-9fd3-4240-a1e1-70dceccf5214?revision=ac058cfc-6ee2-4e4d-91fe-a2eec7fa5ef8",
    expect.objectContaining({ method: "HEAD", cache: "no-store" }),
  );
});

it("does not let a delayed write for an old publication replace the current guest relation", async () => {
  let finishOldRequest!: (response: Response) => void;
  let started!: () => void;
  const oldRequestStarted = new Promise<void>(resolve => { started = resolve; });
  const oldResponse = new Promise<Response>(resolve => { finishOldRequest = resolve; });
  vi.stubGlobal("fetch", vi.fn()
    .mockImplementationOnce(() => { started(); return oldResponse; })
    .mockResolvedValue(new Response(null, { status: 200 })));
  const staleWrite = recordReferenceUsage(publicPhoto, 10);
  await oldRequestStarted;
  const current = { ...publicPhoto, revision: "ac058cfc-6ee2-4e4d-91fe-a2eec7fa5ef9" };
  await setReferenceBookmark(current, true);

  finishOldRequest(new Response(null, { status: 200 }));
  await expect(staleWrite).rejects.toThrow("Reference publication changed");
  expect(await listReferenceRelations()).toEqual([{ ...current, bookmarkedAt: expect.any(Number) }]);
});

it("checks one guest page at a time and advances past revoked records", async () => {
  const fetchImage = vi.fn(async () => new Response(null, { status: 200 }));
  vi.stubGlobal("fetch", fetchImage);
  const photos = Array.from({ length: 13 }, (_, index) => ({
    ...publicPhoto,
    key: `public:photo-${index}`,
  }));
  await Promise.all(photos.map((photo, index) => recordReferenceUsage(photo, index + 1)));

  fetchImage.mockClear();
  fetchImage.mockResolvedValueOnce(new Response(null, { status: 404 }));
  const first = await listReferenceRelationPage();
  expect(fetchImage).toHaveBeenCalledTimes(12);
  expect(first.items).toHaveLength(11);
  expect(first.next).toBe(11);

  const second = await listReferenceRelationPage(undefined, first.next);
  expect(second).toEqual({ items: [{ ...photos[0], lastUsedAt: 1 }], next: undefined });
  expect(fetchImage).toHaveBeenCalledTimes(13);
});

it("refreshes the visible prefix when a relation disappears between page requests", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 200 })));
  const photos = Array.from({ length: 13 }, (_, index) => ({
    ...publicPhoto,
    key: `public:page-${index}`,
  }));
  await Promise.all(photos.map((photo, index) => recordReferenceUsage(photo, index + 1)));

  const first = await listReferenceRelationPage(undefined, 0, undefined, true);
  expect(first.items).toHaveLength(12);
  await updateGuestReferenceRelation(photos[12], () => undefined);

  const second = await listReferenceRelationPage(undefined, first.next, undefined, true);
  expect(second.items.map(item => item.key)).toEqual(photos.slice(0, 12).reverse().map(photo => photo.key));
  expect(second.next).toBeUndefined();
});
