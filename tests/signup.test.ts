import { expect, it } from "vitest";
import { isExistingSignup, isSignupCode, signupError, signupValidationError } from "../src/features/auth/signup";

it("requires an email and matching passwords of at least eight characters", () => {
  expect(signupValidationError(" ", "password", "password")).toBeDefined();
  expect(signupValidationError("person@example.com", "short", "short")).toBeDefined();
  expect(signupValidationError("person@example.com", "password", "different")).toBeDefined();
  expect(signupValidationError("person@example.com", "password", "password")).toBeUndefined();
});

it("preserves leading zeros in numeric verification codes", () => {
  expect(isSignupCode("012345")).toBe(true);
  expect(isSignupCode("0123456789")).toBe(true);
  for (const invalid of ["12345", "01234567890", "01a345"]) {
    expect(isSignupCode(invalid)).toBe(false);
  }
});

it("recognizes existing accounts without turning delivery failures into a successful request", () => {
  expect(isExistingSignup("user_already_exists")).toBe(true);
  expect(isExistingSignup("email_exists")).toBe(true);
  expect(isExistingSignup("over_email_send_rate_limit")).toBe(false);
  expect(signupError("verify", "otp_expired")).toContain("만료");
  expect(signupError("resend", "over_email_send_rate_limit")).toContain("너무 많습니다");
});
