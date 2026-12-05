import Link from "next/link";

const destinations = [
  { id: "public", label: "공개 레퍼런스" },
  { id: "saved", label: "저장된 레퍼런스" },
  { id: "my-photos", label: "내 사진" },
] as const;

export type LibraryTab = (typeof destinations)[number]["id"];
type Destination = LibraryTab | "account";

const iconPaths: Record<Destination, string> = {
  public: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM16 8l-2.5 5.5L8 16l2.5-5.5L16 8Z",
  saved: "M5 2h14v20H6a2 2 0 0 1-2-2V3a1 1 0 0 1 1-1Zm-1 17a2 2 0 0 1 2-2h13",
  "my-photos": "M3 3h18v18H3V3Zm0 15 6-6 3 3 4-4 5 5m-7-8a1 1 0 1 0 0-.01",
  account: "M16 7a4 4 0 1 0-8 0 4 4 0 0 0 8 0ZM4 21v-2a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v2",
};

const destinationStyle = "relative flex min-h-12 items-center justify-center rounded-sm text-neutral-500 outline-offset-[-4px] focus-visible:outline-2 focus-visible:outline-neutral-900 library-destination-motion";

function DestinationIcon({ destination }: { destination: Destination }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-[18px]">
      <path d={iconPaths[destination]} />
    </svg>
  );
}

type LibraryBottomNavProps = {
  tab: LibraryTab;
  disabled: boolean;
  onTabChange?: (tab: LibraryTab) => void;
} | { tab: "account" };

export function LibraryBottomNav(props: LibraryBottomNavProps) {
  const { tab } = props;
  return (
    <nav aria-label="하단 메뉴"
      className="relative shrink-0 bg-white pb-[env(safe-area-inset-bottom)] border-t border-neutral-100 shadow-[0_-2px_5px_rgba(0,0,0,0.04)]">
      <div className="relative mx-auto grid w-[min(100%,19rem)] grid-cols-4">
        <span
          aria-hidden="true"
          className={"pointer-events-none absolute inset-y-0 left-0 grid w-1/4 place-items-center library-indicator-motion"}
          style={{ transform: `translateX(${Object.keys(iconPaths).indexOf(tab) * 100}%)` }}
        >
          <span className="h-8 w-11 rounded-full bg-neutral-100" />
        </span>
        {destinations.map(({ id, label }) => props.tab === "account" ? (
          <Link key={id} href={id === "public" ? "/" : `/?tab=${id}`} aria-label={label} className={destinationStyle}>
            <DestinationIcon destination={id} />
          </Link>
        ) : (
          <button key={id} type="button" aria-label={label} aria-pressed={tab === id}
            disabled={props.disabled} onClick={props.onTabChange ? () => props.onTabChange?.(id) : undefined}
            className={`${destinationStyle} cursor-pointer aria-pressed:text-neutral-950 disabled:cursor-wait`}>
            <DestinationIcon destination={id} />
          </button>
        ))}
        {tab === "account" ? (
          <span role="link" aria-label="마이페이지" aria-current="page" className={`${destinationStyle} text-neutral-950`}>
            <DestinationIcon destination="account" />
          </span>
        ) : (
          <Link href="/login" aria-label="마이페이지" className={destinationStyle}>
            <DestinationIcon destination="account" />
          </Link>
        )}
      </div>
    </nav>
  );
}
