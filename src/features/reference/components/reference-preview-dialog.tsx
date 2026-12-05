"use client";

import { LoadingSkeleton, SkeletonBlock } from "@/components/loading-skeleton";
import Image from "next/image";
import { useEffect, useId, useRef, useState } from "react";
import type { CaptureMode } from "../../../types/capture";
import type { ReferenceRelationTarget } from "../../../types/reference";
import { listReferenceRelations, setReferenceBookmark } from "../reference-relations";

const modes: ReadonlyArray<{ value: CaptureMode; label: string }> = [
  { value: "pose", label: "포즈 따라하기" },
  { value: "full-composition", label: "사진 전체 따라하기" },
];

type Props = {
  label: string;
  image: string | Blob | ((signal: AbortSignal) => Promise<Blob>);
  pending: boolean;
  error?: string;
  relation?: ReferenceRelationTarget;
  ownerId?: string;
  onBookmarkChanged: () => void;
  onClose: () => void;
  onStart: (mode: CaptureMode, image: string | Blob) => void;
};

export function ReferencePreviewDialog({
  label, image, pending, error, relation, ownerId, onBookmarkChanged, onClose, onStart,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [mode, setMode] = useState<CaptureMode>("pose");
  const [blobSource, setBlobSource] = useState<{ blob: Blob; url: string } | null>();
  const [failedSrc, setFailedSrc] = useState<string>();
  const [loadedSrc, setLoadedSrc] = useState<string>();
  const staticSource = typeof image === "string" && !image.startsWith("/api/references/") ? image : undefined;
  const src = staticSource ?? blobSource?.url;
  const selectionImage = staticSource ?? blobSource?.blob;
  const imageError = (!staticSource && blobSource === null) || (src !== undefined && failedSrc === src);

  function close() {
    dialog.current?.close();
    onClose();
  }

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  useEffect(() => {
    if (staticSource) return;
    const source = image;
    const controller = new AbortController();
    let url: string | undefined;

    async function load() {
      try {
        let blob: Blob;
        if (typeof source === "string") {
          const response = await fetch(source, { cache: "no-store", signal: controller.signal });
          if (!response.ok) throw new Error("Preview unavailable");
          blob = await response.blob();
        } else {
          blob = typeof source === "function" ? await source(controller.signal) : source;
        }
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setBlobSource({ blob, url });
      } catch {
        if (!controller.signal.aborted) setBlobSource(null);
      }
    }

    void load();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [image, staticSource]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={event => {
        event.preventDefault();
        close();
      }}
      className={"fixed inset-0 m-auto h-dvh max-h-dvh w-full max-w-lg overflow-y-auto bg-white text-neutral-950 scheme-light backdrop:bg-neutral-950/20 library-preview-motion"}
    >
      <div className="flex min-h-full flex-col gap-3 px-6 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]">
        <header className="grid grid-cols-[2.75rem_1fr_2.75rem] items-center">
          <button
            type="button"
            aria-label="뒤로 가기"
            onClick={close}
            className="-ml-2 grid size-11 cursor-pointer place-items-center rounded-sm focus-visible:outline-2"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="size-5">
              <path d="m15 18-6-6 6-6" />
            </svg>
          </button>
          <h1 id={titleId} className="text-center text-base font-semibold">레퍼런스</h1>
          {relation && (
            <ReferenceBookmark key={`${ownerId ?? "guest"}:${relation.key}:${relation.revision ?? ""}`}
              target={relation} ownerId={ownerId} disabled={pending || imageError || !src}
              onChanged={onBookmarkChanged} />
          )}
        </header>
        <div className="relative grid min-h-56 flex-1 place-items-center">
          {imageError && <p role="alert" className="text-sm text-neutral-700">레퍼런스 사진을 열지 못했습니다.</p>}
          {!imageError && (!src || loadedSrc !== src) && (
            <div className="absolute inset-0">
              <LoadingSkeleton label="레퍼런스 사진 불러오는 중">
                <SkeletonBlock className="absolute inset-0 rounded-sm" />
              </LoadingSkeleton>
            </div>
          )}
          {!imageError && src && (
            <Image src={src} alt={label} fill unoptimized sizes="(max-width: 512px) 100vw, 512px"
              onLoad={() => setLoadedSrc(src)} onError={() => setFailedSrc(src)} className="rounded-sm object-contain" />
          )}
        </div>
        <form className="flex flex-col gap-3" onSubmit={event => {
          event.preventDefault();
          if (selectionImage && !imageError && !pending) onStart(mode, selectionImage);
        }}>
          <fieldset disabled={pending} className="flex flex-col">
            <legend className="text-sm text-neutral-600">촬영 모드</legend>
            {modes.map(({ value, label }) => (
              <label key={value} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                <input type="radio" name={titleId} value={value} checked={mode === value}
                  onChange={() => setMode(value)} className="size-5 shrink-0 cursor-pointer accent-neutral-950" />
                {label}
              </label>
            ))}
          </fieldset>
          {pending && <p role="status" className="text-sm">레퍼런스 사진을 분석하고 있습니다.</p>}
          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          <button
            type="submit"
            disabled={!src || imageError || pending}
            className="min-h-11 cursor-pointer rounded-lg bg-neutral-800 px-4 py-2 text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-800 disabled:cursor-default disabled:bg-neutral-500"
          >
            이 레퍼런스로 촬영하기
          </button>
        </form>
      </div>
    </dialog>
  );
}

function ReferenceBookmark({ target, ownerId, disabled, onChanged }: {
  target: ReferenceRelationTarget;
  ownerId?: string;
  disabled: boolean;
  onChanged: () => void;
}) {
  const [saved, setSaved] = useState<boolean>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const lifetime = useRef<AbortController>(null);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void listReferenceRelations(ownerId).then(items => {
      if (controller.signal.aborted) return;
      setSaved(items.some(item => item.bookmarkedAt !== undefined && (
        (item.key === target.key && item.revision === target.revision)
        || (item.aliasKey === target.key && item.aliasRevision === target.revision)
      )));
    }).catch(() => {
      if (!controller.signal.aborted) setError("저장 상태를 확인하지 못했습니다.");
    });
    return () => {
      controller.abort();
      lifetime.current = null;
    };
  }, [ownerId, reload, target.key, target.revision]);

  async function toggle() {
    if (saved === undefined || busy) return;
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted) return;
    setBusy(true);
    setError(undefined);
    try {
      await setReferenceBookmark(target, !saved, ownerId);
      if (signal.aborted) return;
      setSaved(!saved);
      onChanged();
    } catch {
      if (!signal.aborted) setError("저장 상태를 변경하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  return (
    <>
      <button type="button" aria-label={saved === undefined && error ? "저장 상태 다시 확인" : "레퍼런스 북마크"}
        aria-pressed={saved} disabled={disabled || busy || (saved === undefined && !error)}
        onClick={() => {
          if (saved === undefined) {
            setError(undefined);
            setReload(value => value + 1);
          } else {
            void toggle();
          }
        }}
        className="grid size-11 place-items-center rounded-sm focus-visible:outline-2 disabled:opacity-50">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill={saved ? "currentColor" : "none"}
          stroke="currentColor" strokeWidth="2" strokeLinejoin="round" className="size-5">
          <path d="M6 4h12v16l-6-4-6 4V4Z" />
        </svg>
      </button>
      {error && <p role="alert" className="col-span-3 text-sm text-red-700">{error}</p>}
    </>
  );
}
