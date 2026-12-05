"use client";

import { Suspense, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Logo } from "@/components/Logo";
import { useCaptureSession } from "@/features/session/capture-session-provider";
import { LibraryBottomNav } from "./library-bottom-nav";

export function LibraryLayout({ children }: { children: ReactNode }) {
  const content = useRef<HTMLElement>(null);
  const pathname = usePathname();
  const { account } = useCaptureSession();
  const showSignIn = pathname === "/login" && account.status !== "signed-in";
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-white text-neutral-950 scheme-light">
      <header className={`mx-auto w-full max-w-lg shrink-0 ${showSignIn
        ? "px-[13%] pt-[max(clamp(2rem,16dvh,9rem),env(safe-area-inset-top))] pb-4 sm:px-16 [&_[data-logo]]:relative [&_[data-logo]]:left-[10px] [&_[data-logo]]:-top-[10px]"
        : "px-[7.5%] pt-[max(0.75rem,env(safe-area-inset-top))] pb-2.5 sm:px-9"}`}>
        <Logo />
      </header>
      <main
        ref={content}
        className={`mx-auto flex min-h-0 w-full max-w-lg flex-1 flex-col overflow-y-auto overscroll-y-contain scroll-py-2 ${showSignIn ? "gap-8 px-[15%] pt-1 pb-6 sm:px-18" : "gap-5 px-[7.5%] pt-4 pb-8 sm:px-9"}`}
      >
        {children}
      </main>
      <Suspense fallback={<div aria-hidden="true" className="h-[calc(4rem+1px+env(safe-area-inset-bottom))] shrink-0" />}>
        <LibraryBottomNav content={content} />
      </Suspense>
    </div>
  );
}
