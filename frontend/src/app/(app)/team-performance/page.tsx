import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/forbidden";
import { ListSkeleton } from "@/components/list-states";
import { PerformanceView } from "./performance-view";

export const metadata: Metadata = { title: "Team performance" };

export default function TeamPerformancePage() {
  return (
    <RequirePermission anyOf={["sourcing.work", "sourcing.manage"]}>
      <Suspense fallback={<ListSkeleton label="Loading team performance" />}>
        <PerformanceView />
      </Suspense>
    </RequirePermission>
  );
}
