"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { LoadingSkeleton, SkeletonBlock } from "@/components/loading-skeleton";
import { getSupabaseBrowserClient, requestSupabaseSignup } from "../../../lib/supabase/browser";
import { useCaptureSession } from "../../session/capture-session-provider";
import { isExistingSignup, isSignupCode, minimumSignupPasswordLength, signupError, signupValidationError } from "../signup";
import { SignupForm } from "./signup-form";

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
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [authForm, setAuthForm] = useState<"home" | "login" | "signup">("home");
  const [deletionOwner, setDeletionOwner] = useState<string>();
  const accountId = account.status === "signed-in" ? account.id : undefined;
  const [previousAccountId, setPreviousAccountId] = useState(accountId);
  const confirmDeletion = accountId !== undefined && deletionOwner === accountId;

  if (accountId !== previousAccountId) {
    setPreviousAccountId(accountId);
    setDeletionOwner(undefined);
  }
  const [signupEmail, setSignupEmail] = useState<string>();
  const [previousAccountStatus, setPreviousAccountStatus] = useState(account.status);

  if (account.status !== previousAccountStatus) {
    setPreviousAccountStatus(account.status);
    if (previousAccountStatus === "signed-in") {
      changeAuthForm("home");
    }
  }

  function completeSignIn(userId: string) {
    if (fromReview && guestReviewSignInAttempt !== undefined) {
      dispatch({ type: "claim-guest-review", attemptId: guestReviewSignInAttempt, ownerId: userId });
      router.replace("/review");
    } else if (returnToLibraryTab) {
      router.replace(`/?tab=${nextTab}`);
    }
  }

  function changeAuthForm(form: "home" | "login" | "signup") {
    setAuthForm(form);
    setSignupEmail(undefined);
    setMessage(undefined);
    setNotice(undefined);
  }

  async function signIn(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = getSupabaseBrowserClient();
    if (request.current || !client || account.status !== "signed-out") return;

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
      else if (data.user && mounted.current) completeSignIn(data.user.id);
    } catch {
      setMessage(signInError());
    } finally {
      if (passwordInput instanceof HTMLInputElement) passwordInput.value = "";
      request.current = false;
      setPending(false);
    }
  }

  async function submitSignup(action: "signup" | "verify" | "resend", form?: HTMLFormElement) {
    const client = getSupabaseBrowserClient();
    if (request.current || !client || account.status !== "signed-out") return;

    const fields = form && new FormData(form);
    const email = signupEmail ?? String(fields?.get("email") ?? "").trim();
    const password = String(fields?.get("password") ?? "");
    const confirmation = String(fields?.get("passwordConfirmation") ?? "");
    const token = String(fields?.get("token") ?? "").trim();
    if (!email) return;

    setNotice(undefined);
    if (action === "signup") {
      const error = signupValidationError(email, password, confirmation);
      if (error) {
        setMessage(error);
        return;
      }
    } else if (action === "verify" && !isSignupCode(token)) {
      setMessage("이메일에 표시된 숫자 인증번호를 입력해 주세요.");
      return;
    }

    request.current = true;
    setPending(true);
    setMessage(undefined);
    try {
      if (action === "signup") {
        const response = await requestSupabaseSignup(email, password);
        if (!response) return;
        const { data, error } = response;
        if (data.session) {
          // An auto-confirmed session is isolated from the app and never persisted.
          setMessage("현재 이메일 인증을 이용할 수 없습니다. 잠시 후 다시 시도해 주세요.");
        } else if (error && !isExistingSignup(error.code)) {
          setMessage(signupError(action, error.code));
        } else {
          setSignupEmail(email);
        }
      } else if (action === "verify") {
        const { data, error } = await client.auth.verifyOtp({ email, token, type: "email" });
        if (error || !data.session) {
          setMessage(signupError(action, error?.code));
        } else {
          changeAuthForm("home");
          if (mounted.current) completeSignIn(data.session.user.id);
        }
      } else {
        const { error } = await client.auth.resend({ email, type: "signup" });
        if (error && !isExistingSignup(error.code) && error.code !== "user_not_found") {
          setMessage(signupError(action, error.code));
        } else {
          setNotice("인증이 필요한 경우 새 인증번호를 보냈습니다. 받은 편지함을 확인해 주세요.");
        }
      }
    } catch {
      setMessage(signupError(action));
    } finally {
      if (action === "signup") {
        for (const name of ["password", "passwordConfirmation"]) {
          const input = form?.elements.namedItem(name);
          if (input instanceof HTMLInputElement) input.value = "";
        }
      }
      request.current = false;
      setPending(false);
    }
  }

  async function deleteAccount(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const client = getSupabaseBrowserClient();
    if (!client || request.current || account.status !== "signed-in" || deletionOwner !== account.id) return;
    const form = event.currentTarget;
    const password = String(new FormData(form).get("password") ?? "");
    request.current = true;
    setPending(true);
    setMessage(undefined);
    try {
      const { data } = await client.auth.getSession();
      const session = data.session;
      if (session?.user.id !== account.id) {
        setMessage("세션이 만료되었습니다. 다시 로그인해 주세요.");
        return;
      }
      const response = await fetch("/api/account/delete", {
        method: "POST",
        headers: { Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (!response.ok) {
        setMessage(response.status === 403 ? "비밀번호를 확인해 주세요."
          : response.status === 401 ? "세션이 만료되었습니다. 다시 로그인해 주세요."
            : response.status === 409 ? "이 계정에 찰칵 외 저장소 데이터가 있습니다. 관리자에게 문의해 주세요."
              : response.status === 429 ? "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요."
                : "회원 탈퇴를 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.");
        return;
      }
      const { data: current } = await client.auth.getSession();
      if (current.session && current.session.user.id !== session.user.id) return;
      dispatch({ type: "reset" });
      try {
        await client.auth.signOut({ scope: "local" });
      } finally {
        if (mounted.current) router.replace("/");
      }
    } catch {
      setMessage("요청 결과를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      form.reset();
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
    setNotice(undefined);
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
      {account.status === "signed-out" && authForm === "home" && (
        <section aria-label="계정 시작" className="flex flex-col gap-3 rounded-xl border border-neutral-200 p-5">
          <p className="text-sm text-neutral-600">
            {returnToLibraryTab
              ? `로그인하면 선택한 ‘${nextTab === "saved" ? "저장된 레퍼런스" : "내 사진"}’ 탭으로 이동해요.`
              : "촬영 사진과 저장한 레퍼런스를 계정에서 볼 수 있어요."}
          </p>
          <button type="button" onClick={() => changeAuthForm("login")}
            className="min-h-11 rounded-lg bg-neutral-800 px-4 text-sm font-medium text-white">로그인</button>
          <button type="button" onClick={() => changeAuthForm("signup")}
            className="min-h-11 rounded-lg border border-neutral-300 px-4 text-sm font-medium">회원가입</button>
        </section>
      )}
      {account.status === "signed-out" && authForm !== "home" && (
        <button type="button" disabled={pending} onClick={() => changeAuthForm("home")}
          className="min-h-11 self-start text-sm underline underline-offset-4">마이페이지로 돌아가기</button>
      )}
      {account.status === "signed-out" && authForm === "login" && (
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
          <button type="button" disabled={pending} onClick={() => changeAuthForm("signup")}
            className="min-h-11 self-center text-sm underline underline-offset-4">
            회원가입
          </button>
        </form>
      )}
      {account.status === "signed-out" && authForm === "signup" && (
        <SignupForm email={signupEmail} pending={pending} minimumPasswordLength={minimumSignupPasswordLength}
          onSignUp={event => { event.preventDefault(); void submitSignup("signup", event.currentTarget); }}
          onVerify={event => { event.preventDefault(); void submitSignup("verify", event.currentTarget); }}
          onResend={() => { void submitSignup("resend"); }}
          onBack={() => changeAuthForm("login")} onEditEmail={() => changeAuthForm("signup")} />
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
            {pending && !confirmDeletion ? "로그아웃 중…" : "로그아웃"}
          </button>
          <section aria-labelledby="account-management" className="grid gap-3 border-t border-neutral-200 pt-4">
            <h2 id="account-management" className="text-sm font-medium">계정 관리</h2>
            {confirmDeletion ? (
              <form key={deletionOwner} method="post" onSubmit={deleteAccount} aria-busy={pending} className="grid gap-3">
                <p className="text-sm text-neutral-700">계정의 촬영 사진, 등록 레퍼런스, 저장·이용 이력이 영구 삭제되고 공개 레퍼런스가 철회됩니다. 기기 보관함과 다운로드한 파일은 기기에 남습니다.</p>
                <label className="grid gap-1 text-sm">
                  비밀번호 확인
                  <input name="password" type="password" autoComplete="current-password" required disabled={pending}
                    className="min-h-11 min-w-0 rounded-lg border border-neutral-300 px-3 text-base" />
                </label>
                <button type="submit" disabled={pending} className="min-h-11 rounded-lg bg-red-700 px-3 text-sm font-medium text-white disabled:opacity-60">
                  {pending ? "삭제 중…" : "계정 영구 삭제"}
                </button>
                <button type="button" disabled={pending} onClick={() => { setDeletionOwner(undefined); setMessage(undefined); }}
                  className="min-h-11 text-sm underline">취소</button>
              </form>
            ) : (
              <button type="button" disabled={pending} onClick={() => { setDeletionOwner(account.id); setMessage(undefined); }}
                className="min-h-11 justify-self-start text-sm text-red-700 underline underline-offset-4">회원 탈퇴</button>
            )}
          </section>
        </>
      )}
      {notice && <p role="status" className="text-sm text-neutral-700">{notice}</p>}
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
