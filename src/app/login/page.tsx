import { Suspense } from "react";
import { AccountPanel, AccountSkeleton } from "@/features/auth/components/account-panel";
import { LibraryBottomNav } from "@/features/reference/components/library-bottom-nav";
import { LibraryLayout } from "@/features/reference/components/library-layout";

export default function LoginPage() {
  return (
    <LibraryLayout navigation={<LibraryBottomNav tab="account" />}>
      <h1 className="text-xl leading-tight font-semibold">마이페이지</h1>
      <Suspense fallback={<AccountSkeleton />}>
        <AccountPanel />
      </Suspense>
    </LibraryLayout>
  );
}
