"use client";

import { LoadingSkeleton, PhotoGridSkeleton, SkeletonBlock } from "@/components/loading-skeleton";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAccount } from "../../auth/use-account";
import { PublicationValidationControl } from "../../reference/components/publication-validation-control";
import type { ChooseReference } from "../../reference/components/user-references";
import { analyzeReferenceBlob } from "../../reference/reference-analysis";
import { deletePhoto, downloadPhoto, listPhotos, type GalleryPhoto } from "../photo-repository";

type GalleryOptions = { onChooseReference?: ChooseReference };

export function PrivateGallery({ onChooseReference }: GalleryOptions) {
  const account = useAccount();
  if (account.status === "checking") return <PhotoGridSkeleton label="로그인 상태 확인 중" />;
  if (account.status === "unconfigured") return <p>개인 사진첩이 아직 연결되지 않았습니다.</p>;
  if (account.status !== "signed-in") {
    return <Link href="/login" className="flex min-h-11 w-fit items-center rounded-full bg-neutral-800 px-5 text-sm font-medium text-white">로그인하고 사진첩 보기</Link>;
  }
  return (
    <>
      {!onChooseReference && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <p>{account.email ?? "로그인했습니다."}</p>
          <Link href="/login" className="underline underline-offset-4">계정 관리</Link>
        </div>
      )}
      <PhotoPages key={account.id} ownerId={account.id}
        onChooseReference={onChooseReference} />
    </>
  );
}

function PhotoPages({ ownerId, onChooseReference }: GalleryOptions & { ownerId: string }) {
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);

  function reload() {
    setPage(0);
    setRevision(value => value + 1);
  }

  return (
    <PhotoPage
      key={`${page}:${revision}`}
      ownerId={ownerId}
      onChooseReference={onChooseReference}
      page={page}
      onPage={setPage}
      onReload={reload}
    />
  );
}

function PhotoPage({ ownerId, onChooseReference, page, onPage, onReload }: GalleryOptions & {
  ownerId: string;
  page: number;
  onPage: (page: number) => void;
  onReload: () => void;
}) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof listPhotos>> | "error">();

  useEffect(() => {
    const controller = new AbortController();
    void listPhotos(ownerId, page, controller.signal).then(list => {
      if (!controller.signal.aborted) setResult(list);
    }).catch(() => {
      if (!controller.signal.aborted) setResult("error");
    });
    return () => controller.abort();
  }, [ownerId, page]);

  if (!result) return <PhotoGridSkeleton label="사진첩 불러오는 중" />;
  if (result === "error") {
    return (
      <>
        <p role="alert">사진첩을 불러오지 못했습니다.</p>
        <button type="button" onClick={onReload} className="self-start underline">다시 시도</button>
      </>
    );
  }

  return (
    <>
      {result.photos.length === 0 && <p>저장한 사진이 없습니다.</p>}
      <ul className="grid grid-cols-[38%_38%] justify-between gap-y-3.5">
        {result.photos.map(photo => (
          <li key={photo.name}>
            <PhotoCard ownerId={ownerId} photo={photo}
              onChooseReference={onChooseReference} onDeleted={onReload} />
          </li>
        ))}
      </ul>
      <nav aria-label="사진첩 페이지" className="flex gap-4">
        {page > 0 && <button type="button" onClick={() => onPage(page - 1)} className="underline">이전 사진</button>}
        {result.hasMore && <button type="button" onClick={() => onPage(page + 1)} className="underline">다음 사진</button>}
      </nav>
    </>
  );
}

function PhotoCard({ ownerId, photo, onChooseReference, onDeleted }: GalleryOptions & {
  ownerId: string;
  photo: GalleryPhoto;
  onDeleted: () => void;
}) {
  const [preview, setPreview] = useState<string | null>();
  const [revision, setRevision] = useState(0);
  const [deleteState, setDeleteState] = useState<"idle" | "confirm" | "deleting" | "error">("idle");
  const deleting = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    void downloadPhoto(ownerId, photo.name, controller.signal).then(blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setPreview(url);
    }).catch(() => {
      if (!controller.signal.aborted) setPreview(null);
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
      setPreview(undefined);
    };
  }, [ownerId, photo.name, revision]);

  async function remove() {
    if (deleting.current) return;
    deleting.current = true;
    setDeleteState("deleting");
    try {
      await deletePhoto(ownerId, photo.name);
      onDeleted();
    } catch {
      setDeleteState("error");
    } finally {
      deleting.current = false;
    }
  }

  function choosePhoto() {
    const label = "저장한 사진";
    const image = (signal: AbortSignal) => downloadPhoto(ownerId, photo.name, signal);
    onChooseReference?.({
      label,
      image,
      load: async signal => analyzeReferenceBlob(photo.id ?? `capture:${ownerId}:${photo.name}`, await image(signal), signal),
      relation: photo.id ? { key: `own:${photo.id}`, label } : undefined,
    });
  }

  const label = "저장한 사진";
  const date = photo.createdAt && new Date(photo.createdAt).toLocaleDateString("ko-KR");

  return (
    <article className="min-w-0 text-sm">
      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-sm bg-neutral-100">
        {preview && (
          // The authenticated download is rendered from a local Blob URL.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt={label} width={300} height={450} className="size-full object-cover" />
        )}
        {preview === undefined && <LoadingSkeleton label="사진 불러오는 중"><SkeletonBlock className="aspect-[2/3]" /></LoadingSkeleton>}
        {preview === null && (
          <div className="p-2">
            <p>사진을 열지 못했습니다.</p>
            <button type="button" className="min-h-11 underline" onClick={() => {
              setPreview(undefined);
              setRevision(value => value + 1);
            }}>다시 불러오기</button>
          </div>
        )}
        {preview && onChooseReference && deleteState === "idle" && (
          <button type="button" aria-label={date ? `${date} 사진을 레퍼런스로 사용` : "레퍼런스로 사용"}
            className="absolute inset-0 size-full cursor-pointer outline-offset-[-3px] focus-visible:outline-2 focus-visible:outline-white"
            onClick={choosePhoto} />
        )}
      </div>
      <details className="text-neutral-700">
        <summary className="min-h-11 cursor-pointer py-3" aria-label={date ? `${date} 사진 관리` : "사진 관리"}>사진 관리</summary>
        {date && <time dateTime={photo.createdAt ?? undefined}>{date}</time>}
        {preview && deleteState === "idle" && (
          <>
            <a href={preview} download={photo.name} className="flex min-h-11 items-center underline underline-offset-4">기기에 다운로드</a>
            <PublicationValidationControl source="capture" ownerId={ownerId} name={photo.name} />
          </>
        )}
        {deleteState === "idle" && (
          <button type="button" className="min-h-11 underline underline-offset-4" onClick={() => setDeleteState("confirm")}>사진 삭제</button>
        )}
        {deleteState !== "idle" && (
          <div className="flex flex-wrap gap-2">
            <p className="w-full" role={deleteState === "error" ? "alert" : undefined}>
              {deleteState === "error" ? "사진을 삭제하지 못했습니다." : "이 사진을 사진첩에서 삭제할까요?"}
            </p>
            <button type="button" disabled={deleteState === "deleting"} className="min-h-11 underline" onClick={() => { void remove(); }}>
              {deleteState === "deleting" ? "삭제하는 중…" : "삭제 확인"}
            </button>
            <button type="button" disabled={deleteState === "deleting"} className="min-h-11 underline" onClick={() => setDeleteState("idle")}>취소</button>
          </div>
        )}
      </details>
    </article>
  );
}
