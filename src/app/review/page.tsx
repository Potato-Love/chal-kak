"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import type { CaptureResult } from "@/types/capture";
import { diagnoseCapture } from "@/features/capture/post-capture-diagnosis";
import { ReviewSave, reviewSecondaryAction } from "@/features/gallery/components/review-save";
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
    <section aria-label="촬영 사진" className="flex flex-col gap-3">
      {/* The photo is a local Blob managed through the element refs. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img ref={preview} alt="촬영한 사진" className="aspect-[3/4] w-full rounded-sm bg-neutral-100 object-contain" />
      <a
        ref={download}
        download={`chal-kak-${result.snapshot.capturedAtMs}.jpg`}
        className={reviewSecondaryAction}
      >
        기기에 다운로드
      </a>
    </section>
  );
}

export default function ReviewPage() {
  const { session, dispatch, usageRecordingFailed } = useCaptureSession();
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
  const { face } = result.snapshot;
  const diagnosis = diagnoseCapture(result.snapshot);
  return (
    <main className="mx-auto flex w-full max-w-lg flex-1 flex-col gap-5 bg-white px-6 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))] text-neutral-950 scheme-light">
      <header className="flex min-h-11 items-center justify-center">
        <h1 className="text-base font-semibold">촬영 결과</h1>
      </header>

      <CapturePhoto result={result} />

      <section aria-label="촬영 당시 판정" className="space-y-3">
        <dl className="flex flex-wrap gap-2 text-sm">
          {result.snapshot.captureMatch === "acceptable" && <div className="flex gap-2 rounded-full bg-neutral-100 px-3 py-1.5">
            <dt className="text-neutral-600">레퍼런스</dt>
            <dd className="font-medium">대체로 일치</dd>
          </div>}
          {face?.kind !== "face-only" && <div className="flex gap-2 rounded-full bg-neutral-100 px-3 py-1.5">
            <dt className="text-neutral-600">자세</dt>
            <dd className="font-medium">{diagnosis.pose}</dd>
          </div>}
          {face && <>
            <FaceAssessment label="얼굴 방향" status={face.direction} />
            <FaceAssessment label="눈 상태" status={face.eyes} />
          </>}
          {diagnosis.composition && (
            <div className="flex gap-2 rounded-full bg-neutral-100 px-3 py-1.5">
              <dt className="text-neutral-600">{face?.kind === "face-only" ? "얼굴 구도" : "구도"}</dt>
              <dd className="font-medium">{diagnosis.composition}</dd>
            </div>
          )}
        </dl>
        {diagnosis.tip && <p className="text-sm text-neutral-700">{diagnosis.tip}</p>}
      </section>
      {diagnosis.details && (
        <details className="rounded-lg border border-neutral-200 px-4 text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 font-medium focus-visible:outline-2">
            추가 사진 진단
            <span aria-hidden="true" className="text-neutral-500">⌄</span>
          </summary>
          <dl className="grid gap-2 border-t border-neutral-100 pt-3 pb-4">
            {diagnosis.details.map(detail => (
              <div key={detail.label} className="flex justify-between gap-4">
                <dt className="text-neutral-600">{detail.label}</dt>
                <dd className="text-right">{detail.result}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {usageRecordingFailed && <p role="status" className="text-sm text-neutral-600">레퍼런스 이용 이력을 저장하지 못했습니다.</p>}
      <footer className="mt-auto flex flex-col gap-2.5">
        <ReviewSave key={session.attemptId} result={result} />
        <div className="grid grid-cols-2 gap-2.5">
          <button type="button" className={reviewSecondaryAction} onClick={() => {
            retaking.current = true;
            dispatch({ type: "retake" });
            router.replace("/camera");
          }}>
            재촬영
          </button>
          <button type="button" className="min-h-11 cursor-pointer rounded-lg bg-neutral-800 px-4 py-2 text-sm font-medium text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-800" onClick={() => {
            dispatch({ type: "reset" });
            router.replace("/");
          }}>
            완료
          </button>
        </div>
      </footer>
    </main>
  );
}
const faceStatusLabels = {
  matched: "일치",
  "not-matched": "보정 필요",
  unavailable: "분석 불가",
  excluded: "비교 대상 아님",
  disabled: "비교 해제됨",
} as const;

function FaceAssessment({ label, status }: { label: string; status: keyof typeof faceStatusLabels }) {
  return (
    <div className="flex gap-2 rounded-full bg-neutral-100 px-3 py-1.5">
      <dt className="text-neutral-600">{label}</dt>
      <dd className="font-medium">{faceStatusLabels[status]}</dd>
    </div>
  );
}
