"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useCaptureSession } from "../../session/capture-session-provider";
import type { CaptureResult } from "../../../types/capture";
import { saveCapturePhoto } from "../photo-repository";

export const reviewSecondaryAction = "flex min-h-11 w-full cursor-pointer items-center justify-center rounded-lg border border-neutral-200 px-4 py-2 text-center text-sm font-medium text-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-default disabled:opacity-60";

export function ReviewSave({ result }: { result: CaptureResult }) {
  const { account, session, dispatch } = useCaptureSession();
  if (account.status === "checking") return null;
  if (account.status === "unconfigured") return <p className="text-sm text-neutral-600">개인 사진첩이 아직 연결되지 않았습니다.</p>;
  if (account.status !== "signed-in") {
    return (
      <Link href="/login?from=review" className={reviewSecondaryAction} onClick={() => {
        dispatch({ type: "begin-guest-review-sign-in", attemptId: session.attemptId });
      }}>
        로그인하고 사진첩에 저장
      </Link>
    );
  }
  return <SaveButton key={account.id} ownerId={account.id} result={result} />;
}

function SaveButton({ ownerId, result }: { ownerId: string; result: CaptureResult }) {
  const pending = useRef(false);
  const [status, setStatus] = useState<"ready" | "saving" | "saved" | "error">("ready");

  async function save() {
    if (pending.current || status === "saved") return;
    pending.current = true;
    setStatus("saving");
    try {
      await saveCapturePhoto(ownerId, result);
      setStatus("saved");
    } catch {
      setStatus("error");
    } finally {
      pending.current = false;
    }
  }

  if (status === "saved") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <p role="status">사진첩에 저장했습니다.</p>
        <Link href="/gallery" className="underline">사진첩 보기</Link>
      </div>
    );
  }

  return (
    <div>
      <button type="button" disabled={status === "saving"} onClick={() => { void save(); }} className={reviewSecondaryAction}>
        {status === "saving" ? "사진첩에 저장하는 중…" : "사진첩에 저장"}
      </button>
      {status === "error" && <p role="alert" className="mt-2 text-sm text-red-700">사진을 저장하지 못했습니다. 다시 시도해 주세요.</p>}
    </div>
  );
}
