"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CaptureMode } from "../../../types/capture";
import { PrivateGallery } from "../../gallery/components/private-gallery";
import { useCaptureSession } from "../../session/capture-session-provider";
import { LibraryBottomNav, type LibraryTab } from "./library-bottom-nav";
import { PublicReferenceCards } from "./public-reference-cards";
import { ReferencePreviewDialog } from "./reference-preview-dialog";
import { SavedReferenceRelations } from "./saved-reference-relations";
import { AccountReferences, LocalReferences, type ReferenceCandidate } from "./user-references";

const headings: Record<LibraryTab, string> = {
  public: "레퍼런스 탐색",
  saved: "저장된 레퍼런스",
  "my-photos": "내 사진",
};

export function ReferenceLibrary({ initialTab = "public" }: { initialTab?: LibraryTab }) {
  const router = useRouter();
  const { dispatch, account } = useCaptureSession();
  const ownerId = account.status === "signed-in" ? account.id : undefined;
  const active = useRef<AbortController | null>(null);
  const content = useRef<HTMLElement>(null);
  const [tab, setTab] = useState<LibraryTab>(initialTab);
  const [savedOpened, setSavedOpened] = useState(initialTab === "saved");
  const [preview, setPreview] = useState<{ candidate: ReferenceCandidate; ownerId?: string }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [cloudRevision, setCloudRevision] = useState<{ ownerId: string; version: number }>();
  const [relationsRevision, setRelationsRevision] = useState(0);
  const currentPreview = preview?.ownerId === ownerId ? preview?.candidate : undefined;
  const checkingAccount = account.status === "checking";
  const libraryDisabled = checkingAccount || (pending && !currentPreview);

  const closePreview = useCallback(() => {
    active.current?.abort();
    active.current = null;
    setPreview(undefined);
    setPending(false);
    setError(undefined);
  }, []);

  useEffect(() => {
    dispatch({ type: "reset" });
    return closePreview;
  }, [dispatch, closePreview]);

  useEffect(() => closePreview, [ownerId, closePreview]);

  function openPreview(candidate: ReferenceCandidate) {
    if (active.current || libraryDisabled) return;
    setPreview({ candidate, ownerId });
  }

  async function select(mode: CaptureMode, previewImage: string | Blob) {
    if (!currentPreview || active.current || checkingAccount) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError(undefined);
    const selectedAtMs = Date.now();
    try {
      const result = await currentPreview.load(controller.signal);
      if (controller.signal.aborted) return;
      if (result.ok) {
        dispatch({
          type: "select", ownerId,
          selection: { reference: result.reference, mode, selectedAtMs, previewImage, relation: currentPreview.relation },
        });
        setPreview(undefined);
        router.push("/camera");
        return;
      }
      setError(result.message);
    } catch {
      if (controller.signal.aborted) return;
      setError("레퍼런스 사진을 불러오지 못했습니다. 다시 시도해 주세요.");
    }
    active.current = null;
    setPending(false);
  }

  return (
    <div className="flex h-dvh flex-col bg-white text-neutral-950 scheme-light">
      <main ref={content} className="mx-auto flex min-h-0 w-full max-w-lg flex-1 flex-col gap-8 overflow-y-auto scroll-py-2 px-[7.5%] pt-[max(clamp(2rem,9dvh,4.5rem),env(safe-area-inset-top))] pb-10 sm:px-9">
        <h1 className="text-xl leading-tight font-semibold">{headings[tab]}</h1>
        {tab === "public" && <PublicReferenceCards disabled={libraryDisabled} choose={openPreview} />}
        {tab === "saved" && !checkingAccount && (
          <SavedReferenceRelations key={`${ownerId ?? "guest"}:${relationsRevision}`}
            ownerId={ownerId} disabled={libraryDisabled} choose={openPreview} />
        )}
        {savedOpened && (
          <div hidden={tab !== "saved"} className={tab === "saved" ? "flex flex-1 flex-col gap-5" : "hidden"}>
            <AccountReferences
              key={ownerId ? `${ownerId}:${cloudRevision?.ownerId === ownerId ? cloudRevision.version : 0}` : "guest"}
              ownerId={ownerId}
              disabled={libraryDisabled}
              choose={openPreview}
            />
            <LocalReferences
              key={ownerId ?? "device"}
              disabled={libraryDisabled}
              ownerId={ownerId}
              choose={openPreview}
              onUploaded={id => setCloudRevision(current => ({ ownerId: id, version: (current?.version ?? 0) + 1 }))}
            />
          </div>
        )}
        {tab === "my-photos" && <PrivateGallery onChooseReference={openPreview} />}
      </main>
      <LibraryBottomNav
        tab={tab}
        disabled={pending || checkingAccount}
        onTabChange={nextTab => {
          if (nextTab === tab) return;
          if (tab === "public" && nextTab !== "public" && account.status !== "signed-in") {
            router.push(`/login?nextTab=${nextTab}`);
            return;
          }
          content.current?.scrollTo(0, 0);
          setTab(nextTab);
          if (nextTab === "saved") setSavedOpened(true);
        }}
      />
      {currentPreview && (
        <ReferencePreviewDialog
          label={currentPreview.label}
          image={currentPreview.image}
          pending={pending || checkingAccount}
          error={error}
          relation={currentPreview.relation}
          ownerId={ownerId}
          onBookmarkChanged={() => setRelationsRevision(value => value + 1)}
          onClose={closePreview}
          onStart={(mode, image) => { void select(mode, image); }}
        />
      )}
    </div>
  );
}
