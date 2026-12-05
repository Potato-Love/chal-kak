import { Suspense } from "react";
import { AccountPanel, AccountSkeleton } from "@/features/auth/components/account-panel";

export default function LoginPage() {
  return (
    <Suspense fallback={
      <>
        <h1 className="text-xl leading-tight font-semibold">로그인</h1>
        <AccountSkeleton />
      </>
    }>
      <AccountPanel />
    </Suspense>
  );
}
