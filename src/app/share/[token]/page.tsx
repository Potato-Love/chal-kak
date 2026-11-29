import type { Metadata } from "next";
import { Suspense } from "react";
import { SharedPhoto } from "@/features/sharing/components/shared-photo";
import { isShareToken } from "@/features/sharing/share-token";

export const metadata: Metadata = {
  title: "공유 사진 · 찰칵",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

async function SharedPhotoContent({ params }: Pick<PageProps<"/share/[token]">, "params">) {
  const { token } = await params;
  if (!isShareToken(token)) return <p>만료되었거나 사용할 수 없는 공유 링크입니다.</p>;
  return <SharedPhoto key={token} token={token} />;
}

export default function SharePage({ params }: PageProps<"/share/[token]">) {
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-4 px-6 py-12">
      <h1 className="text-2xl font-semibold">공유 사진</h1>
      <Suspense fallback={<p role="status">공유 사진을 불러오고 있습니다.</p>}>
        <SharedPhotoContent params={params} />
      </Suspense>
    </main>
  );
}
