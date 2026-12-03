import type { ReactNode } from "react";

export function LoadingSkeleton({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="status" className="w-full">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="motion-safe:animate-pulse">{children}</div>
    </div>
  );
}

export function SkeletonBlock({ className }: { className: string }) {
  return <div className={`bg-neutral-200/80 ${className}`} />;
}

export function PhotoGridSkeleton({ label }: { label: string }) {
  return (
    <LoadingSkeleton label={label}>
      <div className="grid grid-cols-[38%_38%] justify-between">
        <SkeletonBlock className="aspect-[2/3] rounded-sm" />
        <SkeletonBlock className="aspect-[2/3] rounded-sm" />
      </div>
    </LoadingSkeleton>
  );
}
