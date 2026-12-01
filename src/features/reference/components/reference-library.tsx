"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { CaptureMode } from "../../../types/capture";
import { useAccount } from "../../auth/use-account";
import { useCaptureSession } from "../../session/capture-session-provider";
import { defaultReferences } from "../default-references";
import { analyzeReference } from "../reference-analysis";
import { AccountReferences, LocalReferences, type ChooseReference } from "./user-references";

export function ReferenceLibrary() {
  const router = useRouter();
  const { dispatch } = useCaptureSession();
  const account = useAccount();
  const ownerId = account.status === "signed-in" ? account.id : undefined;
  const active = useRef<{ controller: AbortController; scope: "device" | "account" } | null>(null);
  const [mode, setMode] = useState<CaptureMode>("pose");
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState<string>();
  const [cloudRevision, setCloudRevision] = useState<{ ownerId: string; version: number }>();

  useEffect(() => {
    dispatch({ type: "reset" });
    return () => {
      active.current?.controller.abort();
      active.current = null;
      // App Router may preserve the Library while another route is visible.
      setPending(undefined);
    };
  }, [dispatch]);

  useEffect(() => {
    return () => {
      if (active.current?.scope !== "account") return;
      active.current.controller.abort();
      active.current = null;
      setPending(undefined);
    };
  }, [ownerId]);

  async function select(
    key: string,
    load: Parameters<ChooseReference>[1],
    selectedAtMs: number,
    scope: "device" | "account",
  ) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = { controller, scope };
    setPending(key);
    setError(undefined);
    try {
      const result = await load(controller.signal);
      if (controller.signal.aborted) return;
      if (result.ok) {
        dispatch({ type: "select", selection: { reference: result.reference, mode, selectedAtMs } });
        router.push("/camera");
        setPending(undefined);
        return;
      }
      setError(result.message);
    } catch {
      if (controller.signal.aborted) return;
      setError("레퍼런스 사진을 불러오지 못했습니다. 다시 시도해 주세요.");
    }
    active.current = null;
    setPending(undefined);
  }

  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-6 px-6 py-12">
      <header className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">레퍼런스 라이브러리</h1>
        <nav aria-label="계정과 사진첩" className="flex shrink-0 gap-3 text-sm">
          <Link href="/login" className="underline">계정</Link>
          <Link href="/gallery" className="underline">사진첩</Link>
        </nav>
      </header>
      <fieldset disabled={pending !== undefined} className="flex flex-wrap gap-4">
        <legend className="mb-2 text-sm font-medium">촬영 모드</legend>
        <label className="flex items-center gap-2">
          <input type="radio" name="capture-mode" checked={mode === "pose"} onChange={() => setMode("pose")} />
          포즈 따라하기
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="capture-mode" checked={mode === "full-composition"} onChange={() => setMode("full-composition")} />
          포즈와 구도 따라하기
        </label>
      </fieldset>
      {pending && <p role="status">레퍼런스 사진을 분석하고 있습니다.</p>}
      {error && <p role="alert">{error}</p>}
      <section aria-label="기본 레퍼런스">
      <h2 className="mb-3 text-lg font-semibold">기본 레퍼런스</h2>
      <ul className="grid grid-cols-2 gap-3">
        {defaultReferences.map(entry => (
          <li key={entry.id}>
            <button
              type="button"
              disabled={pending !== undefined}
              onClick={() => { void select(entry.id, signal => analyzeReference(entry, signal), Date.now(), "device"); }}
              className="w-full overflow-hidden rounded-lg border border-current focus-visible:outline-2 disabled:cursor-wait"
            >
              <span className="block aspect-[3/4]">
                <Image src={entry.imageUrl} alt="" width={entry.width} height={entry.height} className="h-full w-full object-contain" unoptimized />
              </span>
              <span className="block px-2 py-2 text-sm">{entry.label}</span>
            </button>
          </li>
        ))}
      </ul>
      </section>
      <LocalReferences
        disabled={pending !== undefined}
        ownerId={ownerId}
        choose={(key, load) => { void select(key, load, Date.now(), "device"); }}
        onUploaded={id => setCloudRevision(current => ({ ownerId: id, version: (current?.version ?? 0) + 1 }))}
      />
      <AccountReferences
        key={ownerId ? `${ownerId}:${cloudRevision?.ownerId === ownerId ? cloudRevision.version : 0}` : "guest"}
        ownerId={ownerId}
        canSignIn={account.status === "signed-out"}
        disabled={pending !== undefined}
        choose={(key, load) => { void select(key, load, Date.now(), "account"); }}
      />
    </main>
  );
}
