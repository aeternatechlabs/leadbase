import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/forbidden";
import { ListSkeleton } from "@/components/list-states";
import { DialerView } from "./dialer-view";

export const metadata: Metadata = { title: "Dialer" };

export default function DialerPage() {
  return (
    <RequirePermission permission="dialer.use">
      {/* The view reads ?queue= from the URL, which the static build renders in Suspense. */}
      <Suspense fallback={<ListSkeleton label="Loading the dialer" />}>
        <DialerView />
      </Suspense>
    </RequirePermission>
  );
}
