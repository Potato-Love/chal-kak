"use client";

import { LoadingSkeleton, SkeletonBlock } from "@/components/loading-skeleton";
import { useEffect, useRef, useState } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";

type Action = "validate" | "status" | "publish" | "withdraw";
type OwnerImage = { source: "capture" | "import"; ownerId: string; name: string };
type PublicationResult = { ok: true; published?: boolean } | { ok: false; message: string };

const publicationEnabled = process.env.NEXT_PUBLIC_CHALKAK_DEV_PUBLICATION === "1";
const signInMessage = "다시 로그인한 뒤 확인해 주세요.";
const unavailableMessage = "지금은 이 작업을 진행할 수 없습니다. 잠시 뒤 다시 시도해 주세요.";

async function requestPublication({ source, ownerId, name }: OwnerImage, action: Action, signal: AbortSignal): Promise<PublicationResult> {
  const auth = await getSupabaseBrowserClient()?.auth.getSession();
  signal.throwIfAborted();
  const session = auth?.data.session;
  if (!session || session.user.id !== ownerId) return { ok: false, message: signInMessage };

  const params = new URLSearchParams({ source, name, action });
  const response = await fetch(`/api/references/validate-publication?${params}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${session.access_token}` },
    signal,
  });
  const result: { ok?: boolean; published?: boolean; message?: string } = await response.json();
  if (response.ok && result.ok) return { ok: true, published: result.published };
  const message = response.status === 422
    ? result.message ?? "이 사진은 레퍼런스 검증을 통과하지 못했습니다."
    : response.status === 401 ? signInMessage
    : response.status === 404 || response.status === 409 ? "저장된 사진이 변경됐습니다. 목록을 다시 확인해 주세요."
    : unavailableMessage;
  return { ok: false, message };
}

export function PublicationValidationControl({ source, ownerId, name, disabled = false }: OwnerImage & { disabled?: boolean }) {
  const [published, setPublished] = useState<boolean>();
  const [statusError, setStatusError] = useState(false);
  const [statusRetry, setStatusRetry] = useState(0);
  const [pending, setPending] = useState<Action>();
  const [notice, setNotice] = useState<{ text: string; error: boolean }>();
  const active = useRef<AbortController | undefined>(undefined);

  useEffect(() => () => active.current?.abort(), []);

  useEffect(() => {
    if (!publicationEnabled) return;
    const controller = new AbortController();
    void requestPublication({ source, ownerId, name }, "status", controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (result.ok && typeof result.published === "boolean") setPublished(result.published);
      else setStatusError(true);
    }).catch(() => {
      if (!controller.signal.aborted) setStatusError(true);
    });
    return () => controller.abort();
  }, [source, ownerId, name, statusRetry]);

  async function run(action: "validate" | "publish" | "withdraw") {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(action);
    setNotice(undefined);
    try {
      const result = await requestPublication({ source, ownerId, name }, action, controller.signal);
      if (controller.signal.aborted) return;
      if (!result.ok) {
        setNotice({ text: result.message, error: true });
        return;
      }
      if (action !== "validate") setPublished(action === "publish");
      setNotice({
        text: action === "publish" ? "공개 레퍼런스에 게시했습니다."
          : action === "withdraw" ? "공개를 철회했습니다."
          : "레퍼런스 검증을 통과했습니다.",
        error: false,
      });
    } catch {
      if (!controller.signal.aborted) setNotice({ text: unavailableMessage, error: true });
    } finally {
      if (!controller.signal.aborted) setPending(undefined);
      active.current = undefined;
    }
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button type="button" disabled={disabled || !!pending} onClick={() => { void run("validate"); }} className="min-h-11 underline">
        레퍼런스 검증
      </button>
      {publicationEnabled && (
        published !== undefined ? (
          <>
            <p className="text-xs">{published ? "공개 레퍼런스에 표시 중" : "비공개"}</p>
            <button type="button" disabled={disabled || !!pending}
              onClick={() => { void run(published ? "withdraw" : "publish"); }} className="min-h-11 underline">
              {published ? "공개 철회" : "공개 레퍼런스로 게시"}
            </button>
          </>
        ) : statusError ? (
          <button type="button" disabled={disabled || !!pending} className="min-h-11 underline" onClick={() => {
            setStatusError(false);
            setStatusRetry(value => value + 1);
          }}>공개 상태 다시 확인</button>
        ) : <LoadingSkeleton label="공개 상태 확인 중"><SkeletonBlock className="h-5 w-20 rounded-sm" /></LoadingSkeleton>
      )}
      {pending && <p role="status">{pending === "withdraw" ? "공개를 철회하고 있습니다." : "서버에서 저장된 사진을 검증하고 있습니다."}</p>}
      {notice && <p role={notice.error ? "alert" : "status"}>{notice.text}</p>}
    </div>
  );
}
