"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState, type SubmitEvent } from "react";
import { LoadingSkeleton, SkeletonBlock } from "@/components/loading-skeleton";
import { getSupabaseBrowserClient } from "../../../lib/supabase/browser";
import { useCaptureSession } from "../../session/capture-session-provider";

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

export function AccountSkeleton() {
  return (
    <LoadingSkeleton label="계정 정보 로딩 중">
      <div className="grid gap-4">
        <SkeletonBlock className="h-24 rounded-xl" />
        <SkeletonBlock className="h-12 rounded-lg" />
        <SkeletonBlock className="h-12 rounded-lg" />
      </div>
    </LoadingSkeleton>
  );
}

export function AccountPanel() {
  const { session, dispatch, account, guestReviewSignInAttempt } = useCaptureSession();
  const router = useRouter();
  const searchParams = useSearchParams();
  const fromReview = searchParams.get("from") === "review";
  const nextTab = searchParams.get("nextTab");
  const returnToLibraryTab = !fromReview && (nextTab === "saved" || nextTab === "my-photos");
  const returnToReview = fromReview && session.phase === "review";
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
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error) setMessage(signInError(error.code));
      else if (fromReview && guestReviewSignInAttempt !== undefined && data.user) {
        dispatch({ type: "claim-guest-review", attemptId: guestReviewSignInAttempt, ownerId: data.user.id });
      } else if (returnToLibraryTab && data.user) {
        router.replace(`/?tab=${nextTab}`);
      }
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
      {account.status === "checking" && <AccountSkeleton />}
      {account.status === "signed-out" && (
        <form method="post" onSubmit={signIn} className="flex flex-col gap-5 rounded-xl border border-neutral-200 p-5">
          <div className="space-y-1.5">
            <h2 className="font-semibold">로그인</h2>
            <p className="text-sm text-neutral-600">로그인하면 촬영 사진과 저장한 레퍼런스를 계정에서 볼 수 있어요.</p>
          </div>
          <label className="grid gap-1.5 text-sm text-neutral-700">
            이메일
            <input type="email" name="email" autoComplete="username" required disabled={pending} className="min-h-11 min-w-0 rounded-lg border border-neutral-300 px-3 py-2 text-base text-neutral-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-800 disabled:bg-neutral-50" />
          </label>
          <label className="grid gap-1.5 text-sm text-neutral-700">
            비밀번호
            <input type="password" name="password" autoComplete="current-password" required disabled={pending} className="min-h-11 min-w-0 rounded-lg border border-neutral-300 px-3 py-2 text-base text-neutral-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-800 disabled:bg-neutral-50" />
          </label>
          <button type="submit" disabled={pending} className="min-h-11 cursor-pointer rounded-lg bg-neutral-800 px-4 py-2 text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-wait disabled:opacity-60">
            {pending ? "로그인 중…" : "로그인"}
          </button>
        </form>
      )}
      {account.status === "signed-in" && (
        <>
          <section aria-label="내 계정" className="rounded-xl border border-neutral-200 p-5">
            <h2 className="text-sm font-medium text-neutral-600">내 계정</h2>
            <p className="mt-2 font-semibold break-all">{account.email ?? "로그인된 계정"}</p>
          </section>
          <nav aria-label="내 보관함" className="grid divide-y divide-neutral-200 rounded-xl border border-neutral-200 px-4">
            <AccountLink href="/?tab=my-photos">내 사진</AccountLink>
            <AccountLink href="/?tab=saved">저장된 레퍼런스</AccountLink>
          </nav>
          <button type="button" onClick={() => { void signOut(); }} disabled={pending}
            className="min-h-11 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium disabled:opacity-60">
            {pending ? "로그아웃 중…" : "로그아웃"}
          </button>
        </>
      )}
      {message && <p role="alert" className="text-sm text-red-700">{message}</p>}
      {nextTab === "saved" && !fromReview && (account.status === "signed-out" || account.status === "unconfigured") && (
        <Link href="/?tab=saved" className="flex min-h-11 items-center self-start text-sm text-neutral-700 underline underline-offset-4">
          로그인 없이 기기에 저장된 레퍼런스 보기
        </Link>
      )}
      {returnToReview && <Link href="/review" className="self-start underline">촬영 결과로 돌아가기</Link>}
    </div>
  );
}


function AccountLink({ href, children }: { href: string; children: string }) {
  return (
    <Link href={href} className="flex min-h-12 items-center justify-between gap-4 text-sm font-medium">
      {children}
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-4 text-neutral-500">
        <path d="m9 6 6 6-6 6" />
      </svg>
    </Link>
  );
}
