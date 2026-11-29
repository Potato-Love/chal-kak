"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useAccount } from "../../auth/use-account";
import type { CaptureResult } from "../../../types/capture";
import { saveCapturePhoto } from "../photo-repository";

export function ReviewSave({ result }: { result: CaptureResult }) {
  const account = useAccount();
  if (account.status === "checking") return null;
  if (account.status === "unconfigured") return <p>개인 사진첩이 아직 연결되지 않았습니다.</p>;
  if (account.status !== "signed-in") {
    return <Link href="/login?from=review" className="self-start underline">로그인하고 사진첩에 저장</Link>;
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
      <div className="flex flex-wrap gap-2">
        <p role="status">사진첩에 저장했습니다.</p>
        <Link href="/gallery" className="underline">사진첩 보기</Link>
      </div>
    );
  }

  return (
    <div>
      <button type="button" disabled={status === "saving"} onClick={() => { void save(); }} className="rounded border px-3 py-2">
        {status === "saving" ? "사진첩에 저장하는 중…" : "사진첩에 저장"}
      </button>
      {status === "error" && <p role="alert">사진을 저장하지 못했습니다. 다시 시도해 주세요.</p>}
    </div>
  );
}
