"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAccount } from "../../auth/use-account";
import { PhotoShareControls } from "../../sharing/components/photo-share-controls";
import { deletePhoto, downloadPhoto, listPhotos, type GalleryPhoto } from "../photo-repository";

export function PrivateGallery({ sharingAvailable }: { sharingAvailable: boolean }) {
  const account = useAccount();
  if (account.status === "checking") return <p role="status">로그인 상태를 확인하고 있습니다.</p>;
  if (account.status === "unconfigured") return <p>개인 사진첩이 아직 연결되지 않았습니다.</p>;
  if (account.status !== "signed-in") {
    return <Link href="/login" className="self-start underline">로그인하고 사진첩 보기</Link>;
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <p>{account.email ?? "로그인했습니다."}</p>
        <Link href="/login" className="underline">계정 관리</Link>
      </div>
      <PhotoPages key={account.id} ownerId={account.id} sharingAvailable={sharingAvailable} />
    </>
  );
}

function PhotoPages({ ownerId, sharingAvailable }: { ownerId: string; sharingAvailable: boolean }) {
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
      sharingAvailable={sharingAvailable}
      page={page}
      onPage={setPage}
      onReload={reload}
    />
  );
}

function PhotoPage({ ownerId, sharingAvailable, page, onPage, onReload }: {
  ownerId: string;
  sharingAvailable: boolean;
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

  if (!result) return <p role="status">사진을 불러오고 있습니다.</p>;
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
      <ul className="grid grid-cols-2 gap-4">
        {result.photos.map(photo => (
          <li key={photo.name}>
            <PhotoCard ownerId={ownerId} photo={photo} sharingAvailable={sharingAvailable} onDeleted={onReload} />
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

function PhotoCard({ ownerId, photo, sharingAvailable, onDeleted }: {
  ownerId: string;
  photo: GalleryPhoto;
  sharingAvailable: boolean;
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

  return (
    <article className="flex flex-col gap-2">
      {preview && (
        // The authenticated download is rendered from a local Blob URL.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={preview} alt="저장한 사진" width={300} height={400} className="rounded-lg object-cover" style={{ width: "100%", maxWidth: 300, height: "auto", aspectRatio: "3 / 4" }} />
      )}
      {preview === undefined && <p>사진을 불러오는 중…</p>}
      {preview === null && (
        <>
          <p>사진을 열지 못했습니다.</p>
          <button type="button" className="self-start underline" onClick={() => {
            setPreview(undefined);
            setRevision(value => value + 1);
          }}>사진 다시 불러오기</button>
        </>
      )}
      {photo.createdAt && <time dateTime={photo.createdAt}>{new Date(photo.createdAt).toLocaleDateString("ko-KR")}</time>}
      {sharingAvailable && deleteState === "idle" && <PhotoShareControls name={photo.name} />}
      {deleteState === "idle" && (
        <button type="button" className="self-start underline" onClick={() => setDeleteState("confirm")}>사진 삭제</button>
      )}
      {deleteState !== "idle" && (
        <div className="flex flex-wrap gap-2">
          <p className="w-full">{deleteState === "error" ? "사진을 삭제하지 못했습니다." : "이 사진을 사진첩에서 삭제할까요?"}</p>
          <button type="button" disabled={deleteState === "deleting"} className="underline" onClick={() => { void remove(); }}>
            {deleteState === "deleting" ? "삭제하는 중…" : "삭제 확인"}
          </button>
          <button type="button" disabled={deleteState === "deleting"} className="underline" onClick={() => setDeleteState("idle")}>취소</button>
        </div>
      )}
    </article>
  );
}
