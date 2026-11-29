"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import type { CaptureResult } from "@/types/capture";
import { diagnoseCapture } from "@/features/capture/post-capture-diagnosis";
import { ReviewSave } from "@/features/gallery/components/review-save";
import { useCaptureSession } from "@/features/session/capture-session-provider";

function CapturePhoto({ result }: { result: CaptureResult }) {
  const preview = useRef<HTMLImageElement>(null);
  const download = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const image = preview.current;
    const link = download.current;
    if (!image || !link) return;
    const url = URL.createObjectURL(result.photo);
    image.src = url;
    link.href = url;
    return () => {
      image.removeAttribute("src");
      link.removeAttribute("href");
      URL.revokeObjectURL(url);
    };
  }, [result.photo]);

  return (
    <>
      {/* The photo is a local Blob managed through the element refs. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={preview} alt="촬영한 사진" className="w-full rounded-lg" style={{ width: "100%", aspectRatio: "3 / 4" }} />
      <a
        ref={download}
        download={`chal-kak-${result.snapshot.capturedAtMs}.jpg`}
        className="self-start rounded border px-3 py-2 underline"
      >
        기기에 다운로드
      </a>
    </>
  );
}

export default function ReviewPage() {
  const { session, dispatch } = useCaptureSession();
  const router = useRouter();
  const retaking = useRef(false);

  useEffect(() => {
    if (session.phase === "review") {
      retaking.current = false;
    } else if (session.phase !== "ready" || !retaking.current) {
      router.replace("/");
    }
  }, [router, session.phase]);

  if (session.phase !== "review") return null;
  const { result } = session;
  const diagnosis = diagnoseCapture(result.snapshot);
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-4 px-6 py-12">
      <h1 className="text-2xl font-semibold">촬영 결과</h1>
      <section aria-label="촬영 당시 판정">
        <p>자세 · {diagnosis.pose}</p>
        {diagnosis.composition && <p>구도 · {diagnosis.composition}</p>}
        {diagnosis.tip && <p className="mt-2">{diagnosis.tip}</p>}
      </section>
      <CapturePhoto result={result} />
      {diagnosis.details && (
        <section aria-label="추가 사진 진단">
          <h2 className="mb-2 font-semibold">추가 사진 진단</h2>
          <dl className="grid gap-1 text-sm">
            {diagnosis.details.map(detail => (
              <div key={detail.label} className="flex justify-between gap-4">
                <dt>{detail.label}</dt>
                <dd>{detail.result}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <ReviewSave key={session.attemptId} result={result} />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded border px-3 py-2" onClick={() => {
          retaking.current = true;
          dispatch({ type: "retake" });
          router.replace("/camera");
        }}>
          재촬영
        </button>
        <button type="button" className="rounded border px-3 py-2" onClick={() => {
          dispatch({ type: "reset" });
          router.replace("/");
        }}>
          완료
        </button>
      </div>
    </main>
  );
}
