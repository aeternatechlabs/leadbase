import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/forbidden";
import { ListSkeleton } from "@/components/list-states";
import { RunView } from "./run-view";

export const metadata: Metadata = { title: "Search results" };

export default function RunPage() {
  return (
    <RequirePermission permission="sourcing.manage">
      <Suspense fallback={<ListSkeleton label="Loading the results" />}>
        <RunView />
      </Suspense>
    </RequirePermission>
  );
}
