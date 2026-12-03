import Link from "next/link";
import { PrivateGallery } from "@/features/gallery/components/private-gallery";

export default function GalleryPage() {
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-8 bg-white px-[7.5%] pt-[max(clamp(2rem,9dvh,4.5rem),env(safe-area-inset-top))] pb-10 text-neutral-950 scheme-light sm:px-9">
      <h1 className="text-xl leading-tight font-semibold">내 사진첩</h1>
      <PrivateGallery />
      <Link href="/" className="flex min-h-11 items-center self-start text-sm underline underline-offset-4">레퍼런스 라이브러리</Link>
    </main>
  );
}
