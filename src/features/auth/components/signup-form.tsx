"use client";

import type { SubmitEvent } from "react";

interface SignupFormProps {
  email?: string;
  pending: boolean;
  minimumPasswordLength: number;
  onSignUp: (event: SubmitEvent<HTMLFormElement>) => void;
  onVerify: (event: SubmitEvent<HTMLFormElement>) => void;
  onResend: () => void;
  onBack: () => void;
  onEditEmail: () => void;
}

const inputClass = "min-h-11 min-w-0 rounded-lg border border-neutral-300 px-4 py-2 text-base text-neutral-950 placeholder:text-neutral-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-800 disabled:bg-neutral-50 login-form-input";
const labelClass = "grid gap-1";
const primaryClass = "min-h-11 rounded-lg bg-neutral-800 px-4 py-2 text-white focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60 login-form-action";
const secondaryClass = "min-h-11 self-start underline underline-offset-4 disabled:opacity-60 login-form-action";

export function SignupForm({
  email, pending, minimumPasswordLength, onSignUp, onVerify, onResend, onBack, onEditEmail,
}: SignupFormProps) {
  return (
    <form key={email ? "verify" : "signup"} method="post" onSubmit={email ? onVerify : onSignUp}
      aria-busy={pending} className="login-form-enter flex flex-col gap-2">
      <div className="space-y-1">
        <h2 className="text-xl leading-tight font-semibold">{email ? "이메일 인증" : "회원가입"}</h2>
        <p className="text-sm text-neutral-600">
          {email
            ? "인증번호를 받았다면 입력해 주세요. 메일이 보이지 않으면 스팸함을 확인해 주세요."
            : "가입을 완료하려면 이메일 인증이 필요합니다."}
        </p>
      </div>
      {email ? (
        <>
          <p className="break-all text-sm text-neutral-700">{email}</p>
          <label className={labelClass}>
            인증번호
            <input name="token" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6,10}"
              maxLength={10} placeholder="인증번호 입력" required disabled={pending} className={inputClass} />
          </label>
          <button type="submit" disabled={pending} className={primaryClass}>인증하기</button>
          <div className="flex flex-wrap gap-x-4">
            <button type="button" onClick={onResend} disabled={pending} className={secondaryClass}>인증번호 다시 받기</button>
            <button type="button" onClick={onEditEmail} disabled={pending} className={secondaryClass}>이메일 변경</button>
          </div>
        </>
      ) : (
        <>
          <label className={labelClass}>
            이메일
            <input type="email" name="email" autoComplete="username" placeholder="이메일 입력" required disabled={pending} className={inputClass} />
          </label>
          <label className={labelClass}>
            비밀번호
            <input type="password" name="password" autoComplete="new-password" minLength={minimumPasswordLength}
              placeholder="비밀번호 입력" required disabled={pending} className={inputClass} />
            <span className="text-neutral-600">{minimumPasswordLength}자 이상 입력해 주세요.</span>
          </label>
          <label className={labelClass}>
            비밀번호 확인
            <input type="password" name="passwordConfirmation" autoComplete="new-password"
              placeholder="비밀번호 확인" required disabled={pending} className={inputClass} />
          </label>
          <button type="submit" disabled={pending} className={primaryClass}>인증번호 받기</button>
        </>
      )}
      <button type="button" onClick={onBack} disabled={pending} className={secondaryClass}>로그인으로 돌아가기</button>
    </form>
  );
}
