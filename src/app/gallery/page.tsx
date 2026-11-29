import Link from "next/link";
import { PrivateGallery } from "@/features/gallery/components/private-gallery";

export default function GalleryPage() {
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-4 px-6 py-12">
      <h1 className="text-2xl font-semibold">내 사진첩</h1>
      <PrivateGallery />
      <Link href="/" className="self-start underline">레퍼런스 라이브러리</Link>
    </main>
  );
}
