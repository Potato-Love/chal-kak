import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { PrivateGallery } from "@/features/gallery/components/private-gallery";
import { isShareConfigured } from "@/lib/supabase/server";

async function GalleryContent() {
  await connection();
  return <PrivateGallery sharingAvailable={isShareConfigured()} />;
}

export default function GalleryPage() {
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-4 px-6 py-12">
      <h1 className="text-2xl font-semibold">내 사진첩</h1>
      <Suspense fallback={<p role="status">사진첩을 불러오고 있습니다.</p>}>
        <GalleryContent />
      </Suspense>
      <Link href="/" className="self-start underline">레퍼런스 라이브러리</Link>
    </main>
  );
}
