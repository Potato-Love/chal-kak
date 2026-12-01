"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { LocalReference, ReferenceData } from "../../../types/reference";
import {
  deleteLocalReference, listLocalReferences, putLocalReference, updateLocalReferenceAnalysis,
} from "../../../lib/local-storage/reference-store";
import {
  deleteAccountReference, downloadAccountReference, listAccountReferences, uploadAccountReference,
  type AccountReference,
} from "../account-reference-repository";
import { analyzeReferenceBlob, hasCurrentReferenceAnalysis, type ReferenceAnalysis } from "../reference-analysis";
import { importReference } from "../reference-import";

export type ChooseReference = (
  key: string,
  load: (signal: AbortSignal) => Promise<ReferenceAnalysis>,
) => void;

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
  return <img src={src} alt="" width={128} height={160} loading="lazy" className="h-40 w-full object-contain" />;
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
    return <button type="button" disabled={disabled} className="underline" onClick={() => setStatus("confirm")}>{scope}에서 삭제</button>;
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
      <button type="button" disabled={disabled || status === "busy"} className="underline" onClick={() => { void upload(); }}>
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
  const [entries, setEntries] = useState<LocalReference[]>();
  const [storageError, setStorageError] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const inProgress = useRef(false);

  useEffect(() => {
    let active = true;
    void listLocalReferences().then(value => {
      if (active) setEntries(value);
    }).catch(() => {
      if (active) setStorageError(true);
    });
    return () => { active = false; };
  }, []);

  async function register(file: File, now: number) {
    if (inProgress.current) return;
    inProgress.current = true;
    setRegistering(true);
    setError(undefined);
    setMessage(undefined);
    try {
      const result = await importReference(file, now);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      await putLocalReference(result.entry);
      setEntries(existing => [result.entry, ...(existing ?? [])]);
      setMessage("이 기기에 레퍼런스를 등록했습니다.");
    } catch {
      setError("레퍼런스를 기기에 저장하지 못했습니다.");
    } finally {
      inProgress.current = false;
      setRegistering(false);
    }
  }

  function select(entry: LocalReference) {
    choose(entry.id, async signal => {
      if (hasCurrentReferenceAnalysis(entry.analysis)) {
        return { ok: true, reference: entry.analysis };
      }
      const result = await analyzeReferenceBlob(entry.id, entry.image, signal);
      if (result.ok && hasCurrentReferenceAnalysis(result.reference) && !signal.aborted) {
        const exists = await updateLocalReferenceAnalysis(entry.id, result.reference);
        if (signal.aborted) return result;
        if (!exists) {
          setEntries(existing => existing?.filter(item => item.id !== entry.id));
          return { ok: false, message: "이 기기에서 삭제된 레퍼런스입니다." };
        }
        setEntries(existing => existing?.map(item => item.id === entry.id
          ? { ...item, analysis: result.reference } : item));
      }
      return result;
    });
  }

  return (
    <section aria-label="기기 레퍼런스" className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">이 기기의 레퍼런스</h2>
      {storageError ? <p role="alert">이 브라우저의 레퍼런스 저장소를 열 수 없습니다.</p> : (
        <label className="grid gap-1">
          내 사진 등록
          <input type="file" accept="image/jpeg,image/png,image/webp" disabled={disabled || registering || !entries}
            onChange={event => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void register(file, Date.now());
            }} />
          <span className="text-sm">전신이 보이는 JPEG, PNG, WebP · 가로·세로 256픽셀 이상 · 최대 12MB</span>
        </label>
      )}
      {registering && <p role="status">레퍼런스 사진을 확인하고 있습니다.</p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      <ul className="grid grid-cols-2 gap-3">
        {entries?.map(entry => (
          <li key={entry.id} className="flex flex-col gap-2 break-all">
            <button type="button" disabled={disabled || registering} onClick={() => select(entry)} className="underline">
              <ReferencePreview image={entry.image} />
              <span>{entry.label}</span>
            </button>
            {ownerId && <UploadReference key={ownerId} ownerId={ownerId} entry={entry} disabled={disabled} onUploaded={onUploaded} />}
            <DeleteReference disabled={disabled || registering} scope="기기" onDelete={async () => {
              await deleteLocalReference(entry.id);
              setEntries(existing => existing?.filter(item => item.id !== entry.id));
            }} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AccountReferences({ ownerId, disabled, choose, canSignIn }: {
  ownerId?: string;
  disabled: boolean;
  choose: ChooseReference;
  canSignIn: boolean;
}) {
  const [page, setPage] = useState<(string | null)[]>([null]);
  const [revision, setRevision] = useState(0);

  function reload() {
    setPage([null]);
    setRevision(value => value + 1);
  }

  return (
    <section aria-label="계정 레퍼런스" className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">내 계정의 레퍼런스</h2>
      {ownerId ? (
        <AccountReferencePage key={`${revision}:${page.length}`} ownerId={ownerId}
          before={page[page.length - 1]} disabled={disabled} choose={choose} reload={reload}
          next={cursor => setPage(current => [...current, cursor])}
          previous={page.length > 1 ? () => setPage(current => current.slice(0, -1)) : undefined} />
      ) : canSignIn ? (
        <Link href="/login" className="self-start underline">로그인하고 계정 레퍼런스 보기</Link>
      ) : (
        <p>계정 레퍼런스 서비스가 연결되면 다른 기기에서도 내 사진을 볼 수 있습니다.</p>
      )}
    </section>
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

  const after = list?.hasMore ? list.entries.at(-1)?.name : undefined;

  return (
    <>
      {list === undefined && <p role="status">계정 레퍼런스를 불러오고 있습니다.</p>}
      {list === null && <p role="alert">계정 레퍼런스를 불러오지 못했습니다.</p>}
      {list?.entries.length === 0 && <p>계정에 저장한 레퍼런스가 없습니다.</p>}
      <ul className="grid grid-cols-2 gap-3">
        {list?.entries.map(entry => (
          <AccountCard key={entry.object_id} ownerId={ownerId} entry={entry} choose={choose} disabled={disabled} reload={reload} />
        ))}
      </ul>
      <div className="flex flex-wrap gap-3">
        <button type="button" disabled={disabled} onClick={reload} className="underline">계정 레퍼런스 다시 불러오기</button>
        {previous && <button type="button" disabled={disabled} onClick={previous} className="underline">이전 레퍼런스</button>}
        {after && <button type="button" disabled={disabled} onClick={() => next(after)} className="underline">다음 레퍼런스</button>}
      </div>
    </>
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
    choose(entry.object_id, async signal => {
      const blob = await downloadAccountReference(ownerId, entry.name, signal);
      if (hasCurrentReferenceAnalysis(cached.current)) return { ok: true, reference: cached.current };
      const result = await analyzeReferenceBlob(entry.object_id, blob, signal);
      if (result.ok && hasCurrentReferenceAnalysis(result.reference) && !signal.aborted) {
        cached.current = result.reference;
      }
      return result;
    });
  }

  return (
    <li className="flex flex-col gap-2 break-all">
      <button type="button" disabled={disabled} className="underline" onClick={select}>
        <ReferencePreview ownerId={ownerId} name={entry.name} />
        <span>{entry.label}</span>
      </button>
      <DeleteReference disabled={disabled} scope="계정" onDelete={async () => {
        await deleteAccountReference(ownerId, entry.name);
        reload();
      }} />
    </li>
  );
}
