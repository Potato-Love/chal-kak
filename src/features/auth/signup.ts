export const minimumSignupPasswordLength = 8;

export function signupValidationError(email: string, password: string, confirmation: string) {
  if (!email.trim()) return "이메일을 입력해 주세요.";
  if (password.length < minimumSignupPasswordLength) {
    return `비밀번호를 ${minimumSignupPasswordLength}자 이상 입력해 주세요.`;
  }
  if (password !== confirmation) return "비밀번호와 비밀번호 확인이 일치하지 않습니다.";
}

export function isSignupCode(token: string) {
  return /^[0-9]{6,10}$/.test(token);
}

export function isExistingSignup(code?: string) {
  return code === "user_already_exists" || code === "email_exists";
}

export function signupError(action: "signup" | "verify" | "resend", code?: string) {
  switch (code) {
    case "over_email_send_rate_limit":
    case "over_request_rate_limit":
    case "over_signup_rate_limit":
      return "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.";
    case "otp_expired":
    case "invalid_credentials":
      if (action === "verify") return "인증번호가 올바르지 않거나 만료되었습니다. 번호를 확인하거나 다시 받아 주세요.";
      break;
    case "weak_password":
      return "비밀번호가 보안 기준을 충족하지 않습니다. 더 긴 비밀번호를 사용해 주세요.";
    case "email_address_invalid":
    case "validation_failed":
      if (action === "signup") return "이메일과 비밀번호를 확인해 주세요.";
      break;
    case "signup_disabled":
    case "email_provider_disabled":
      return "현재 회원가입을 이용할 수 없습니다.";
  }

  switch (action) {
    case "signup":
      return "회원가입을 요청하지 못했습니다. 잠시 후 다시 시도해 주세요.";
    case "verify":
      return "이메일 인증을 완료하지 못했습니다. 잠시 후 다시 시도해 주세요.";
    case "resend":
      return "인증번호를 다시 보내지 못했습니다. 잠시 후 다시 시도해 주세요.";
  }
}
