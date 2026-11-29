"use client";

import { useEffect, useRef, useState } from "react";
import { createPhotoShare, getPhotoShare, revokePhotoShare } from "../share-repository";

export function PhotoShareControls({ name }: { name: string }) {
  const [activated, setActivated] = useState(false);
  return (
    <details onToggle={event => {
      if (event.currentTarget.open) setActivated(true);
    }}>
      <summary className="cursor-pointer">공유 링크</summary>
      {activated && <ShareActions name={name} />}
    </details>
  );
}

function ShareActions({ name }: { name: string }) {
  const [share, setShare] = useState<{ expiresAt: string; url?: string } | null>();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const request = useRef(false);
  const linkInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    void getPhotoShare(name, controller.signal).then(expiresAt => {
      if (!controller.signal.aborted) {
        setShare(previous => {
          if (!expiresAt) return null;
          return previous?.expiresAt === expiresAt ? previous : { expiresAt };
        });
      }
    }).catch(() => {
      if (!controller.signal.aborted) setError("공유 상태를 불러오지 못했습니다.");
    });
    return () => controller.abort();
  }, [name, revision]);

  useEffect(() => {
    if (!share) return;
    const wait = Math.max(0, Date.parse(share.expiresAt) - Date.now());
    const timer = setTimeout(() => {
      setShare(current => current === share ? null : current);
      setMessage(undefined);
    }, wait);
    return () => clearTimeout(timer);
  }, [share]);

  async function changeShare(action: "create" | "revoke") {
    if (request.current) return;
    request.current = true;
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    try {
      if (action === "create") {
        setShare(await createPhotoShare(name));
        setMessage("공유 링크를 만들었습니다.");
      } else {
        await revokePhotoShare(name);
        setShare(null);
        setMessage("공유 링크를 철회했습니다.");
      }
    } catch {
      setError(action === "create" ? "공유 링크를 만들지 못했습니다." : "공유 링크를 철회하지 못했습니다.");
    } finally {
      request.current = false;
      setBusy(false);
    }
  }

  async function copy() {
    if (!share?.url) return;
    try {
      await navigator.clipboard.writeText(share.url);
      setMessage("공유 링크를 복사했습니다.");
    } catch {
      linkInput.current?.select();
      setMessage("선택한 링크를 직접 복사해 주세요.");
    }
  }

  return (
    <div className="mt-2 flex flex-col gap-2">
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {share === undefined ? (
        error ? <button type="button" className="self-start underline" onClick={() => {
          setError(undefined);
          setRevision(value => value + 1);
        }}>다시 시도</button> : <p role="status">공유 상태를 확인하고 있습니다.</p>
      ) : (
        <>
          {!share && <p>링크를 받은 사람은 로그인 없이 24시간 동안 사진을 볼 수 있습니다.</p>}
          {share && (
            <p>만료 시간 <time dateTime={share.expiresAt}>{new Date(share.expiresAt).toLocaleString("ko-KR")}</time></p>
          )}
          {share?.url && (
            <>
              <input ref={linkInput} type="text" aria-label="사진 공유 주소" readOnly value={share.url} className="w-full rounded border px-2 py-1" />
              <button type="button" disabled={busy} className="self-start underline" onClick={() => { void copy(); }}>링크 복사</button>
            </>
          )}
          {share && !share.url && <p>다시 공유하려면 새 링크로 교체하세요. 기존 링크는 종료됩니다.</p>}
          {!share?.url && (
            <button type="button" disabled={busy} onClick={() => { void changeShare("create"); }} className="self-start underline">
              {share ? "새 링크로 교체" : "공유 링크 만들기"}
            </button>
          )}
          {share && <button type="button" disabled={busy} onClick={() => { void changeShare("revoke"); }} className="self-start underline">공유 링크 철회</button>}
        </>
      )}
    </div>
  );
}
