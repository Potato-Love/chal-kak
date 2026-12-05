"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useLayoutEffect, type RefObject } from "react";
import { useCaptureSession } from "@/features/session/capture-session-provider";

const destinations = [
  { id: "public", label: "공개 레퍼런스", caption: "탐색" },
  { id: "saved", label: "저장된 레퍼런스", caption: "저장" },
  { id: "my-photos", label: "내 사진", caption: "사진첩" },
  { id: "account", label: "마이페이지", caption: "마이" },
] as const;

type Destination = (typeof destinations)[number]["id"];
export type LibraryTab = Exclude<Destination, "account">;

function readLibraryTab(tab: string | null): LibraryTab {
  return tab === "saved" || tab === "my-photos" ? tab : "public";
}

const iconPaths: Record<Destination, string> = {
  public: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM16 8l-2.5 5.5L8 16l2.5-5.5L16 8Z",
  saved: "M5 2h14v20H6a2 2 0 0 1-2-2V3a1 1 0 0 1 1-1Zm-1 17a2 2 0 0 1 2-2h13",
  "my-photos": "M3 3h18v18H3V3Zm0 15 6-6 3 3 4-4 5 5m-7-8a1 1 0 1 0 0-.01",
  account: "M16 7a4 4 0 1 0-8 0 4 4 0 0 0 8 0ZM4 21v-2a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v2",
};

const destinationStyle = "relative flex min-h-16 flex-col items-center justify-center gap-1 rounded-sm py-1 text-neutral-500 outline-offset-[-4px] focus-visible:outline-2 focus-visible:outline-neutral-900 library-destination-motion";

function DestinationIcon({ destination }: { destination: Destination }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-[21px]">
      <path d={iconPaths[destination]} />
    </svg>
  );
}

export function LibraryBottomNav({ content }: { content: RefObject<HTMLElement | null> }) {
  const { account } = useCaptureSession();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tab = pathname === "/login" ? "account" : readLibraryTab(searchParams.get("tab"));

  useLayoutEffect(() => {
    content.current?.scrollTo(0, 0);
  }, [content, tab]);

  return (
    <nav aria-label="하단 메뉴"
      className="relative shrink-0 bg-white pb-[env(safe-area-inset-bottom)] border-t border-neutral-100 shadow-[0_-2px_5px_rgba(0,0,0,0.04)]">
      <div className="relative mx-auto grid w-[min(100%,22rem)] grid-cols-4">
        <span
          aria-hidden="true"
          className={"pointer-events-none absolute top-1 left-0 grid h-14 w-1/4 place-items-center library-indicator-motion"}
          style={{ transform: `translateX(${destinations.findIndex(({ id }) => id === tab) * 100}%)` }}
        >
          <span className="h-14 w-[min(4.5rem,90%)] rounded-full bg-neutral-100" />
        </span>
        {destinations.map(({ id, label, caption }) => {
          const checking = id === "my-photos" && account.status === "checking";
          const href = {
            public: "/",
            saved: "/?tab=saved",
            "my-photos": account.status === "signed-in" ? "/?tab=my-photos" : "/login?nextTab=my-photos",
            account: "/login",
          }[id];

          return (
            <Link key={id} href={href} aria-label={label} aria-current={id === tab ? "page" : undefined}
              aria-disabled={checking || undefined} className={`${destinationStyle} aria-[current=page]:text-neutral-950`}
              onNavigate={event => {
                if (checking || id === tab) event.preventDefault();
              }}>
              <DestinationIcon destination={id} />
              <span className="text-[11px] leading-none font-medium">{caption}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
