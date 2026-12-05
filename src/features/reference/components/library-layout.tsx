import type { ReactNode, Ref } from "react";
import { Logo } from "@/components/Logo";

type LibraryLayoutProps = {
  children: ReactNode;
  navigation: ReactNode;
  contentRef?: Ref<HTMLElement>;
};

export function LibraryLayout({ children, navigation, contentRef }: LibraryLayoutProps) {
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-white text-neutral-950 scheme-light">
      <header className="mx-auto w-full max-w-lg shrink-0 px-[7.5%] pt-[max(0.75rem,env(safe-area-inset-top))] pb-2 sm:px-9">
        <Logo />
      </header>
      <main
        ref={contentRef}
        className="mx-auto flex min-h-0 w-full max-w-lg flex-1 flex-col gap-8 overflow-y-auto overscroll-y-contain scroll-py-2 px-[7.5%] pt-1 pb-8 sm:px-9"
      >
        {children}
      </main>
      {navigation}
    </div>
  );
}
