"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { CaptureMode } from "../../../types/capture";
import { useCaptureSession } from "../../session/capture-session-provider";
import { defaultReferences } from "../default-references";
import { analyzeReference } from "../reference-analysis";

export function ReferenceLibrary() {
  const router = useRouter();
  const { dispatch } = useCaptureSession();
  const request = useRef(0);
  const busy = useRef(false);
  const [mode, setMode] = useState<CaptureMode>("pose");
  const [pending, setPending] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    dispatch({ type: "reset" });
    return () => {
      request.current += 1;
      busy.current = false;
      // App Router may preserve the Library while another route is visible.
      setPending(undefined);
    };
  }, [dispatch]);

  async function select(entry: (typeof defaultReferences)[number], selectedAtMs: number) {
    if (busy.current) return;
    busy.current = true;
    const id = ++request.current;
    setPending(entry.id);
    setError(undefined);
    const result = await analyzeReference(entry);
    if (id !== request.current) return;
    if (!result.ok) {
      busy.current = false;
      setError(result.message);
      setPending(undefined);
      return;
    }
    dispatch({
      type: "select",
      selection: { reference: result.reference, mode, selectedAtMs },
    });
    router.push("/camera");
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
      <ul className="grid grid-cols-2 gap-3">
        {defaultReferences.map(entry => (
          <li key={entry.id}>
            <button
              type="button"
              disabled={pending !== undefined}
              onClick={() => { void select(entry, Date.now()); }}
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
      {pending && <p role="status">레퍼런스 사진을 분석하고 있습니다.</p>}
      {error && <p role="alert">{error}</p>}
    </main>
  );
}
