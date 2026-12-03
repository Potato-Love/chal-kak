import { Suspense } from "react";
import { PhotoGridSkeleton } from "@/components/loading-skeleton";
import { LibraryBottomNav } from "@/features/reference/components/library-bottom-nav";
import { ReferenceLibrary } from "@/features/reference/components/reference-library";

async function Library({ searchParams }: PageProps<"/">) {
  const { tab } = await searchParams;
  const initialTab = tab === "saved" || tab === "my-photos" ? tab : "public";
  return <ReferenceLibrary key={initialTab} initialTab={initialTab} />;
}

export default function HomePage(props: PageProps<"/">) {
  return (
    <Suspense fallback={
      <div className="flex h-dvh flex-col bg-white text-neutral-950 scheme-light">
        <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-8 px-[7.5%] pt-[max(clamp(2rem,9dvh,4.5rem),env(safe-area-inset-top))] sm:px-9">
          <h1 className="text-xl leading-tight font-semibold">레퍼런스 라이브러리</h1>
          <PhotoGridSkeleton label="라이브러리 로딩 중" />
        </main>
        <LibraryBottomNav tab="public" disabled />
      </div>
    }>
      <Library {...props} />
    </Suspense>
  );
}
