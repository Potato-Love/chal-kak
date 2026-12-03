"use client";

import { PhotoGridSkeleton } from "@/components/loading-skeleton";
import Image from "next/image";
import { useEffect, useState } from "react";
import { downloadPhoto } from "../../gallery/photo-repository";
import { defaultReferences } from "../default-references";
import { loadPublicReference, publicReferenceImageUrl } from "../public-reference-repository";
import { analyzeReference, analyzeReferenceBlob } from "../reference-analysis";
import { listReferenceRelations } from "../reference-relations";
import type { ChooseReference, ReferenceCandidate } from "./user-references";

type Relation = Awaited<ReturnType<typeof listReferenceRelations>>[number];

function referenceCandidate(item: Relation, ownerId?: string): ReferenceCandidate | undefined {
  if (item.key.startsWith("builtin:")) {
    const entry = defaultReferences.find(reference => `builtin:${reference.id}` === item.key);
    if (!entry) return;
    return {
      label: entry.label, image: entry.imageUrl, load: signal => analyzeReference(entry, signal),
      relation: item,
    };
  }
  if (item.key.startsWith("public:") && item.revision) {
    const entry = { id: item.key.slice("public:".length), label: item.label, revision: item.revision, cursor: "" };
    return {
      label: entry.label, image: publicReferenceImageUrl(entry), load: signal => loadPublicReference(entry, signal),
      relation: item,
    };
  }
  if (ownerId && item.key.startsWith("own:") && item.sourceBucket === "capture-photos" && item.objectName) {
    const name = item.objectName;
    const image = (signal: AbortSignal) => downloadPhoto(ownerId, name, signal);
    return {
      label: item.label, image,
      load: async signal => analyzeReferenceBlob(item.key.slice("own:".length), await image(signal), signal),
      relation: item,
    };
  }
}

export function SavedReferenceRelations({ ownerId, disabled, choose }: {
  ownerId?: string;
  disabled: boolean;
  choose: ChooseReference;
}) {
  const [items, setItems] = useState<Relation[] | "error">();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    void listReferenceRelations(ownerId).then(result => {
      if (active) setItems(result);
    }).catch(() => {
      if (active) setItems("error");
    });
    return () => { active = false; };
  }, [ownerId, revision]);

  if (items === undefined) return <PhotoGridSkeleton label="저장 및 이용 목록 불러오는 중" />;
  if (items === "error") {
    return (
      <section aria-label="저장 및 이용 목록" className="flex flex-col gap-2">
        <p role="alert">저장 및 이용 목록을 불러오지 못했습니다.</p>
        <button type="button" className="min-h-11 self-start underline" onClick={() => {
          setItems(undefined);
          setRevision(value => value + 1);
        }}>다시 시도</button>
      </section>
    );
  }

  const entries = items.flatMap(item => {
    const candidate = referenceCandidate(item, ownerId);
    return candidate ? [{ item, candidate }] : [];
  });
  if (!entries.length) return null;

  return (
    <section aria-label="저장 및 이용 목록" className="flex flex-col gap-3">
      <ul className="grid grid-cols-[38%_38%] justify-between gap-y-3.5">
        {entries.map(({ item, candidate }) => (
          <li key={item.key}>
            <button type="button" aria-label={candidate.label} disabled={disabled} onClick={() => choose(candidate)}
              className="relative block aspect-[2/3] w-full cursor-pointer overflow-hidden rounded-sm bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-4">
              <SavedReferenceImage image={candidate.image} label={candidate.label} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SavedReferenceImage({ image, label }: { image: ReferenceCandidate["image"]; label: string }) {
  const [blobUrl, setBlobUrl] = useState<string>();
  const [failedImage, setFailedImage] = useState<string>();

  useEffect(() => {
    if (typeof image === "string") return;
    const controller = new AbortController();
    let url: string | undefined;
    async function load() {
      try {
        const blob = typeof image === "function" ? await image(controller.signal) : image;
        if (controller.signal.aborted || typeof blob === "string") return;
        url = URL.createObjectURL(blob);
        setBlobUrl(url);
      } catch {
        // Keep the text label available for a retry from the preview.
      }
    }
    void load();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [image]);

  const src = typeof image === "string" ? image : blobUrl;
  return src && failedImage !== src ? (
    <Image src={src} alt="" fill sizes="(max-width: 512px) 33vw, 175px" className="object-cover" unoptimized
      onError={() => setFailedImage(src)} />
  ) : <span className="block px-2 text-sm">{label}</span>;
}
