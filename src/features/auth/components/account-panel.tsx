"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useRef, useState, type SubmitEvent } from "react";
import { getSupabaseBrowserClient } from "../../../lib/supabase/browser";
import { useCaptureSession } from "../../session/capture-session-provider";
import { useAccount } from "../use-account";

function signInError(code?: string) {
  switch (code) {
    case "invalid_credentials":
      return "이메일 또는 비밀번호를 확인해 주세요.";
    case "email_not_confirmed":
      return "이메일 인증을 완료한 뒤 로그인해 주세요.";
    case "over_request_rate_limit":
      return "로그인 요청이 많습니다. 잠시 후 다시 시도해 주세요.";
    default:
      return "로그인에 실패했습니다. 잠시 후 다시 시도해 주세요.";
  }
}

export function AccountPanel() {
  const account = useAccount();
  const { session } = useCaptureSession();
  const returnToReview = useSearchParams().get("from") === "review" && session.phase === "review";
  const request = useRef(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();

  async function signIn(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = getSupabaseBrowserClient();
    if (request.current || !client) return;

    const fields = new FormData(event.currentTarget);
    const email = String(fields.get("email") ?? "").trim();
    const password = String(fields.get("password") ?? "");
    const passwordInput = event.currentTarget.elements.namedItem("password");
    request.current = true;
    setPending(true);
    setMessage(undefined);
    try {
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (error) setMessage(signInError(error.code));
    } catch {
      setMessage(signInError());
    } finally {
      if (passwordInput instanceof HTMLInputElement) passwordInput.value = "";
      request.current = false;
      setPending(false);
    }
  }

  async function signOut() {
    const client = getSupabaseBrowserClient();
    if (request.current || !client) return;
    request.current = true;
    setPending(true);
    setMessage(undefined);
    try {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) setMessage("로그아웃에 실패했습니다. 잠시 후 다시 시도해 주세요.");
    } catch {
      setMessage("로그아웃에 실패했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      request.current = false;
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {account.status === "unconfigured" && (
        <p role="status">아직 계정 서비스가 연결되지 않았습니다. 레퍼런스 선택과 촬영은 바로 사용할 수 있습니다.</p>
      )}
      {account.status === "checking" && <p role="status">로그인 상태를 확인하고 있습니다.</p>}
      {account.status === "signed-out" && (
        <form method="post" onSubmit={signIn} className="flex flex-col gap-4">
          <label className="grid gap-1">
            이메일
            <input type="email" name="email" autoComplete="username" required disabled={pending} className="rounded border px-3 py-2" />
          </label>
          <label className="grid gap-1">
            비밀번호
            <input type="password" name="password" autoComplete="current-password" required disabled={pending} className="rounded border px-3 py-2" />
          </label>
          <button type="submit" disabled={pending} className="self-start rounded border px-3 py-2">
            {pending ? "로그인 중…" : "로그인"}
          </button>
        </form>
      )}
      {account.status === "signed-in" && (
        <>
          <p>로그인했습니다{account.email ? ` · ${account.email}` : ""}</p>
          <div className="flex flex-wrap items-center gap-4">
            <Link href="/gallery" className="underline">사진첩</Link>
            <button type="button" onClick={() => { void signOut(); }} disabled={pending} className="rounded border px-3 py-2">
              {pending ? "로그아웃 중…" : "로그아웃"}
            </button>
          </div>
        </>
      )}
      {message && <p role="alert">{message}</p>}
      {returnToReview && <Link href="/review" className="self-start underline">촬영 결과로 돌아가기</Link>}
    </div>
  );
}
