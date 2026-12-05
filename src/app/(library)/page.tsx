import { Suspense } from "react";
import { PhotoGridSkeleton } from "@/components/loading-skeleton";
import { ReferenceLibrary } from "@/features/reference/components/reference-library";

async function Library({ searchParams }: PageProps<"/">) {
  const { tab } = await searchParams;
  const initialTab = tab === "saved" || tab === "my-photos" ? tab : "public";
  return <ReferenceLibrary key={initialTab} initialTab={initialTab} />;
}

export default function HomePage(props: PageProps<"/">) {
  return (
    <Suspense fallback={
      <>
        <h1 className="text-xl leading-tight font-semibold">레퍼런스 탐색</h1>
        <PhotoGridSkeleton label="라이브러리 로딩 중" />
      </>
    }>
      <Library {...props} />
    </Suspense>
  );
}
