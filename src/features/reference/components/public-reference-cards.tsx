"use client";

import { PhotoGridSkeleton } from "@/components/loading-skeleton";
import Image from "next/image";
import { useEffect, useState } from "react";
import { isSupabaseConfigured } from "../../../lib/supabase/browser";
import { defaultReferences } from "../default-references";
import { listPublicReferences, loadPublicReference, publicReferenceImageUrl, type PublicReference } from "../public-reference-repository";
import { analyzeReference } from "../reference-analysis";
import type { ChooseReference } from "./user-references";

export function PublicReferenceCards({ disabled, choose }: { disabled: boolean; choose: ChooseReference }) {
  const [entries, setEntries] = useState<PublicReference[]>([]);
  const [request, setRequest] = useState<{ before: string | null }>({ before: null });
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [next, setNext] = useState<string>();

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const controller = new AbortController();
    void listPublicReferences(request.before, controller.signal).then(page => {
      if (controller.signal.aborted) return;
      setEntries(current => {
        const byId = new Map(request.before === null ? [] : current.map(entry => [entry.id, entry] as const));
        for (const entry of page.entries) byId.set(entry.id, entry);
        return [...byId.values()];
      });
      setNext(page.hasMore ? page.entries.at(-1)?.cursor : undefined);
      setStatus("ready");
    }).catch(() => {
      if (!controller.signal.aborted) setStatus("error");
    });
    return () => controller.abort();
  }, [request]);

  function requestPage(before: string | null) {
    if (before === null) setEntries([]);
    setStatus("loading");
    setRequest({ before });
  }

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    function refresh() {
      if (!document.hidden) requestPage(null);
    }
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);

  return (
    <section aria-label="공개 레퍼런스 목록" className="flex flex-col gap-4">
      <ul className="grid grid-cols-[38%_38%] justify-between gap-y-3.5">
        {defaultReferences.map(entry => (
          <ReferenceCard key={`builtin:${entry.id}`} image={entry.imageUrl} label={entry.label} disabled={disabled}
            onClick={() => choose({
              label: entry.label, image: entry.imageUrl, load: signal => analyzeReference(entry, signal),
              relation: { key: `builtin:${entry.id}`, label: entry.label },
            })} />
        ))}
        {entries.map(entry => {
          const image = publicReferenceImageUrl(entry);
          return <ReferenceCard key={`public:${entry.id}:${entry.revision}`} image={image} label={entry.label} disabled={disabled}
            onClick={() => choose({
              label: entry.label, image, load: signal => loadPublicReference(entry, signal),
              relation: { key: `public:${entry.id}`, revision: entry.revision, label: entry.label },
            })} />;
        })}
      </ul>
      {isSupabaseConfigured && status === "loading" && <PhotoGridSkeleton label="공개 레퍼런스 불러오는 중" />}
      {status === "error" && (
        <div className="flex flex-col items-start gap-2">
          <p role="alert">공개 레퍼런스를 불러오지 못했습니다.</p>
          <button type="button" disabled={disabled} className="min-h-11 underline" onClick={() => requestPage(request.before)}>
            공개 레퍼런스 다시 불러오기
          </button>
        </div>
      )}
      {status === "ready" && next && (
        <button type="button" disabled={disabled} className="min-h-11 self-center underline" onClick={() => requestPage(next)}>
          공개 레퍼런스 더 보기
        </button>
      )}
    </section>
  );
}

function ReferenceCard({ image, label, disabled, onClick }: {
  image: string;
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  const [failedImage, setFailedImage] = useState<string>();
  return (
    <li>
      <button type="button" aria-label={label} disabled={disabled} onClick={onClick}
        className="relative block aspect-[2/3] w-full cursor-pointer overflow-hidden rounded-sm bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-4 disabled:cursor-wait">
        {failedImage === image ? (
          <span className="block px-2 text-sm break-words text-neutral-700">{label}</span>
        ) : (
          <Image src={image} alt="" fill sizes="(max-width: 512px) 33vw, 175px" className="object-cover"
            unoptimized onError={() => setFailedImage(image)} />
        )}
      </button>
    </li>
  );
}
