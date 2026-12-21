import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/forbidden";
import { ListSkeleton } from "@/components/list-states";
import { CallsView } from "./calls-view";

export const metadata: Metadata = { title: "Call history" };

export default function CallsPage() {
  return (
    <RequirePermission permission="calls.read">
      <Suspense fallback={<ListSkeleton label="Loading calls" />}>
        <CallsView />
      </Suspense>
    </RequirePermission>
  );
}
