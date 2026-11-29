import Link from "next/link";
import { Suspense } from "react";
import { AccountPanel } from "@/features/auth/components/account-panel";

export default function LoginPage() {
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-4 px-6 py-12">
      <h1 className="text-2xl font-semibold">계정</h1>
      <Suspense fallback={<p role="status">계정 화면을 불러오고 있습니다.</p>}>
        <AccountPanel />
      </Suspense>
      <Link href="/" className="self-start underline">레퍼런스 라이브러리</Link>
    </main>
  );
}
