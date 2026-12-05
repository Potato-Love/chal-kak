import { Suspense } from "react";
import { PhotoGridSkeleton } from "@/components/loading-skeleton";
import { LibraryBottomNav } from "@/features/reference/components/library-bottom-nav";
import { LibraryLayout } from "@/features/reference/components/library-layout";
import { ReferenceLibrary } from "@/features/reference/components/reference-library";

async function Library({ searchParams }: PageProps<"/">) {
  const { tab } = await searchParams;
  const initialTab = tab === "saved" || tab === "my-photos" ? tab : "public";
  return <ReferenceLibrary key={initialTab} initialTab={initialTab} />;
}

export default function HomePage(props: PageProps<"/">) {
  return (
    <Suspense fallback={
      <LibraryLayout navigation={<LibraryBottomNav tab="public" disabled />}>
        <h1 className="text-xl leading-tight font-semibold">레퍼런스 탐색</h1>
        <PhotoGridSkeleton label="라이브러리 로딩 중" />
      </LibraryLayout>
    }>
      <Library {...props} />
    </Suspense>
  );
}
