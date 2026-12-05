import type { ReactNode } from "react";
import { LibraryLayout } from "@/features/reference/components/library-layout";

export default function LibraryRouteLayout({ children }: { children: ReactNode }) {
  return <LibraryLayout>{children}</LibraryLayout>;
}
