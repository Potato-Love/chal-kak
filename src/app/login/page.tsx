import { Suspense } from "react";
import { AccountPanel, AccountSkeleton } from "@/features/auth/components/account-panel";
import { LibraryBottomNav } from "@/features/reference/components/library-bottom-nav";

export default function LoginPage() {
  return (
    <div className="flex h-dvh flex-col bg-white text-neutral-950 scheme-light">
      <main className="mx-auto min-h-0 w-full max-w-lg flex-1 overflow-y-auto px-[7.5%] pt-[max(clamp(2rem,9dvh,4.5rem),env(safe-area-inset-top))] pb-8 sm:px-9">
        <h1 className="text-xl leading-tight font-semibold">마이페이지</h1>
        <div className="mt-8">
          <Suspense fallback={<AccountSkeleton />}>
            <AccountPanel />
          </Suspense>
        </div>
      </main>
      <LibraryBottomNav tab="account" />
    </div>
  );
}
