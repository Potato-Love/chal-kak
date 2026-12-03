"use client";

import { PhotoGridSkeleton } from "@/components/loading-skeleton";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { LocalReference, ReferenceData, ReferenceRelationTarget } from "../../../types/reference";
import {
  deleteLocalReference, getLocalReference, listLocalReferences, putLocalReference, updateLocalReferenceAnalysis,
} from "../../../lib/local-storage/reference-store";
import {
  deleteAccountReference, downloadAccountReference, listAccountReferences, uploadAccountReference,
  type AccountReference,
} from "../account-reference-repository";
import { analyzeReferenceBlob, hasCurrentReferenceAnalysis, type ReferenceAnalysis } from "../reference-analysis";
import { importReference } from "../reference-import";
import { PublicationValidationControl } from "./publication-validation-control";

export type ReferenceCandidate = {
  label: string;
  image: string | Blob | ((signal: AbortSignal) => Promise<Blob>);
  load: (signal: AbortSignal) => Promise<ReferenceAnalysis>;
  relation?: ReferenceRelationTarget;
};

export type ChooseReference = (candidate: ReferenceCandidate) => void;

function ReferencePreview({ image, ownerId, name }: { image?: Blob; ownerId?: string; name?: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    const source = image ? Promise.resolve(image) :
      ownerId && name ? downloadAccountReference(ownerId, name, controller.signal) : null;
    void source?.then(blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setSrc(url);
    }).catch(() => {
      // A missing preview still leaves the reference name and retry via selection.
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      setSrc(undefined);
    };
  }, [image, ownerId, name]);

  if (!src) return null;
  // Local previews use object URLs rather than the Next image optimizer.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" width={128} height={160} loading="lazy" className="absolute inset-0 size-full object-cover" />;
}

function DeleteReference({ disabled, scope, onDelete }: {
  disabled: boolean;
  scope: "기기" | "계정";
  onDelete: () => Promise<unknown>;
}) {
  const [status, setStatus] = useState<"idle" | "confirm" | "busy" | "error">("idle");
  const pending = useRef(false);

  async function remove() {
    if (pending.current) return;
    pending.current = true;
    setStatus("busy");
    try {
      await onDelete();
      setStatus("idle");
    } catch {
      setStatus("error");
    } finally {
      pending.current = false;
    }
  }

  if (status === "idle") {
    return <button type="button" disabled={disabled} className="min-h-11 self-start text-sm underline underline-offset-4" onClick={() => setStatus("confirm")}>{scope}에서 삭제</button>;
  }
  return (
    <div className="flex flex-wrap gap-2">
      {status === "error" ? <p role="alert">레퍼런스를 삭제하지 못했습니다.</p> : <p>{scope}에서 이 레퍼런스를 삭제할까요?</p>}
      <button type="button" disabled={disabled || status === "busy"} onClick={() => { void remove(); }}>삭제 확인</button>
      <button type="button" disabled={status === "busy"} onClick={() => setStatus("idle")}>취소</button>
    </div>
  );
}

function UploadReference({ ownerId, entry, disabled, onUploaded }: {
  ownerId: string;
  entry: LocalReference;
  disabled: boolean;
  onUploaded: (ownerId: string) => void;
}) {
  const [status, setStatus] = useState<"idle" | "busy" | "saved" | "error">("idle");
  const pending = useRef(false);

  async function upload() {
    if (pending.current) return;
    pending.current = true;
    setStatus("busy");
    try {
      await uploadAccountReference(ownerId, entry);
      setStatus("saved");
      onUploaded(ownerId);
    } catch {
      setStatus("error");
    } finally {
      pending.current = false;
    }
  }

  return (
    <div>
      <button type="button" disabled={disabled || status === "busy"} className="min-h-11 text-sm underline underline-offset-4" onClick={() => { void upload(); }}>
        {status === "busy" ? "계정에 저장 중…" : "계정에 저장"}
      </button>
      {status === "saved" && <p role="status">계정에 저장했습니다.</p>}
      {status === "error" && <p role="alert">계정에 저장하지 못했습니다. 다시 시도해 주세요.</p>}
    </div>
  );
}

export function LocalReferences({ choose, disabled, ownerId, onUploaded }: {
  choose: ChooseReference;
  disabled: boolean;
  ownerId?: string;
  onUploaded: (ownerId: string) => void;
}) {
  const uploadHintId = useId();
  const [entries, setEntries] = useState<LocalReference[]>();
  const [storageError, setStorageError] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [retryEntry, setRetryEntry] = useState<LocalReference>();
  const inProgress = useRef(false);
  const mounted = useRef(false);

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void listLocalReferences().then(value => {
      if (active) setEntries(value);
    }).catch(() => {
      if (active) setStorageError(true);
    });
    return () => { active = false; };
  }, []);

  async function register(input: File | LocalReference) {
    if (inProgress.current) return;
    inProgress.current = true;
    setRegistering(true);
    setError(undefined);
    setMessage(undefined);
    setRetryEntry(undefined);
    try {
      const result = input instanceof File
        ? await importReference(input, Date.now())
        : { ok: true as const, entry: input };
      if (!mounted.current) return;
      if (!result.ok) {
        setError(result.message);
        return;
      }
      if (ownerId) {
        setRetryEntry(result.entry);
        await uploadAccountReference(ownerId, result.entry);
        if (!mounted.current) return;
        setRetryEntry(undefined);
        onUploaded(ownerId);
        setMessage("계정에 레퍼런스를 등록했습니다.");
        return;
      }
      await putLocalReference(result.entry);
      setEntries(existing => [result.entry, ...(existing ?? [])]);
      setMessage("이 기기에 레퍼런스를 등록했습니다.");
    } catch {
      setError(ownerId ? "레퍼런스를 계정에 저장하지 못했습니다." : "레퍼런스를 기기에 저장하지 못했습니다.");
    } finally {
      inProgress.current = false;
      setRegistering(false);
    }
  }

  function select(entry: LocalReference) {
    async function load(signal: AbortSignal): Promise<ReferenceAnalysis> {
      function removed() {
        if (!signal.aborted) setEntries(existing => existing?.filter(item => item.id !== entry.id));
        return { ok: false as const, message: "이 기기에서 삭제된 레퍼런스입니다." };
      }
      const stored = await getLocalReference(entry.id);
      if (!stored) return removed();
      if (hasCurrentReferenceAnalysis(stored.analysis) && stored.analysis.faceAnalysis !== "retry") {
        return { ok: true, reference: stored.analysis };
      }
      const result = await analyzeReferenceBlob(stored.id, stored.image, signal, stored.analysis);
      if (!result.ok || signal.aborted) return result;
      if (hasCurrentReferenceAnalysis(result.reference)) {
        if (!await updateLocalReferenceAnalysis(entry.id, result.reference)) return removed();
        if (signal.aborted) return result;
        setEntries(existing => existing?.map(item => item.id === entry.id
          ? { ...item, analysis: result.reference } : item));
      } else if (!await getLocalReference(entry.id)) {
        return removed();
      }
      return result;
    }
    choose({
      label: entry.label, image: entry.image, load,
      relation: ownerId ? undefined : { key: `local:${entry.id}`, label: entry.label },
    });
  }

  return (
    <section aria-label="기기 레퍼런스" className="flex flex-1 flex-col gap-3">
      {entries === undefined && !storageError && <PhotoGridSkeleton label="기기 레퍼런스 불러오는 중" />}
      {storageError && <p role="alert">이 브라우저의 레퍼런스 저장소를 열 수 없습니다.</p>}
      {registering && <p role="status">레퍼런스 사진을 확인하고 있습니다.</p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {retryEntry && error && (
        <button type="button" disabled={disabled || registering} className="self-start underline"
          onClick={() => { void register(retryEntry); }}>계정 저장 다시 시도</button>
      )}
      {entries && entries.length > 0 && (
        <ul className="grid grid-cols-[38%_38%] justify-between gap-y-3.5">
          {entries.map(entry => (
            <li key={entry.id} className="flex min-w-0 flex-col">
              <button type="button" aria-label={entry.label} disabled={disabled || registering}
                onClick={() => select(entry)} className="relative grid aspect-[2/3] w-full place-items-center overflow-hidden rounded-sm bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-4">
                <span className="px-2 text-sm break-all">{entry.label}</span>
                <ReferencePreview image={entry.image} />
              </button>
              <details className="text-sm text-neutral-700">
                <summary className="min-h-11 cursor-pointer py-3" aria-label={`${entry.label} 관리`}>관리</summary>
                {ownerId && <UploadReference key={ownerId} ownerId={ownerId} entry={entry} disabled={disabled} onUploaded={onUploaded} />}
                <DeleteReference disabled={disabled || registering} scope="기기" onDelete={async () => {
                  await deleteLocalReference(entry.id);
                  setEntries(existing => existing?.filter(item => item.id !== entry.id));
                }} />
              </details>
            </li>
          ))}
        </ul>
      )}
      {(ownerId || !storageError) && (
        <label className="mx-auto mt-auto flex max-w-full flex-col items-center gap-2">
          <input type="file" accept="image/jpeg,image/png,image/webp" disabled={disabled || registering || (!ownerId && !entries)}
            aria-label="레퍼런스 업로드하기" aria-describedby={uploadHintId} className="peer sr-only"
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void register(file);
            }} />
          <span className="flex min-h-11 cursor-pointer items-center rounded-full bg-neutral-800 px-6 text-sm font-medium text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-neutral-800 peer-disabled:cursor-default peer-disabled:opacity-50">
            레퍼런스 업로드하기
          </span>
          <span id={uploadHintId} className="text-center text-xs leading-relaxed text-neutral-600">
            전신 또는 자세를 비교할 관절이 보이는 JPEG, PNG, WebP · 가로·세로 256픽셀 이상 · 최대 12MB
            {ownerId && <span className="mt-1 block">새 사진은 내 계정에 비공개로 저장됩니다.</span>}
          </span>
        </label>
      )}

    </section>
  );
}

export function AccountReferences({ ownerId, disabled, choose }: {
  ownerId?: string;
  disabled: boolean;
  choose: ChooseReference;
}) {
  const [page, setPage] = useState<(string | null)[]>([null]);
  const [revision, setRevision] = useState(0);

  function reload() {
    setPage([null]);
    setRevision(value => value + 1);
  }

  if (!ownerId) return null;
  return (
    <AccountReferencePage key={`${revision}:${page.length}`} ownerId={ownerId}
      before={page[page.length - 1]} disabled={disabled} choose={choose} reload={reload}
      next={cursor => setPage(current => [...current, cursor])}
      previous={page.length > 1 ? () => setPage(current => current.slice(0, -1)) : undefined} />
  );
}

function AccountReferencePage({ ownerId, before, disabled, choose, reload, next, previous }: {
  ownerId: string;
  before: string | null;
  disabled: boolean;
  choose: ChooseReference;
  reload: () => void;
  next: (cursor: string) => void;
  previous?: () => void;
}) {
  const [list, setList] = useState<Awaited<ReturnType<typeof listAccountReferences>> | null>();
  useEffect(() => {
    const controller = new AbortController();
    void listAccountReferences(before, controller.signal).then(result => {
      if (!controller.signal.aborted) setList(result);
    }).catch(() => {
      if (!controller.signal.aborted) setList(null);
    });
    return () => controller.abort();
  }, [ownerId, before]);

  if (list?.entries.length === 0 && !previous) return null;
  const after = list?.hasMore ? list.entries.at(-1)?.name : undefined;

  return (
    <section aria-label="계정 레퍼런스" className="flex flex-col gap-3">
      {list === undefined && <PhotoGridSkeleton label="계정 레퍼런스 불러오는 중" />}
      {list === null && <p role="alert">계정 레퍼런스를 불러오지 못했습니다.</p>}
      {list?.entries.length === 0 && <p>계정에 저장한 레퍼런스가 없습니다.</p>}
      <ul className="grid grid-cols-[38%_38%] justify-between gap-y-3.5">
        {list?.entries.map(entry => (
          <AccountCard key={entry.object_id} ownerId={ownerId} entry={entry} choose={choose} disabled={disabled} reload={reload} />
        ))}
      </ul>
      <div className="flex flex-wrap gap-3">
        {list === null && <button type="button" disabled={disabled} onClick={reload} className="min-h-11 underline">계정 레퍼런스 다시 불러오기</button>}
        {previous && <button type="button" disabled={disabled} onClick={previous} className="underline">이전 레퍼런스</button>}
        {after && <button type="button" disabled={disabled} onClick={() => next(after)} className="underline">다음 레퍼런스</button>}
      </div>
    </section>
  );
}

function AccountCard({ ownerId, entry, choose, disabled, reload }: {
  ownerId: string;
  entry: AccountReference;
  choose: ChooseReference;
  disabled: boolean;
  reload: () => void;
}) {
  const cached = useRef<ReferenceData | undefined>(undefined);

  function select() {
    const download = (signal: AbortSignal) => downloadAccountReference(ownerId, entry.name, signal);
    async function load(signal: AbortSignal): Promise<ReferenceAnalysis> {
      // Revalidate account access on selection, even when the preview downloaded successfully.
      const blob = await download(signal);
      const result = await analyzeReferenceBlob(entry.object_id, blob, signal, cached.current);
      if (result.ok && hasCurrentReferenceAnalysis(result.reference) && !signal.aborted) {
        cached.current = result.reference;
      }
      return result;
    }
    choose({
      label: entry.label, image: download, load,
      relation: { key: `own:${entry.object_id}`, label: entry.label },
    });
  }

  return (
    <li className="flex min-w-0 flex-col">
      <button type="button" aria-label={entry.label} disabled={disabled} onClick={select}
        className="relative grid aspect-[2/3] w-full place-items-center overflow-hidden rounded-sm bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-4">
        <span className="px-2 text-sm break-all">{entry.label}</span>
        <ReferencePreview ownerId={ownerId} name={entry.name} />
      </button>
      <details className="text-sm text-neutral-700">
        <summary className="min-h-11 cursor-pointer py-3" aria-label={`${entry.label} 관리`}>관리</summary>
        <PublicationValidationControl source="import" ownerId={ownerId} name={entry.name} disabled={disabled} />
        <DeleteReference disabled={disabled} scope="계정" onDelete={async () => {
          await deleteAccountReference(ownerId, entry.name);
          reload();
        }} />
      </details>
    </li>
  );
}
