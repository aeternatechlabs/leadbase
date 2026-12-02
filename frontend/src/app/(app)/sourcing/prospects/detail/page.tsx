import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/forbidden";
import { ListSkeleton } from "@/components/list-states";
import { ProspectDetailView } from "./prospect-detail-view";

export const metadata: Metadata = { title: "Prospect" };

export default function ProspectDetailPage() {
  return (
    <RequirePermission anyOf={["sourcing.work", "sourcing.manage"]}>
      <Suspense fallback={<ListSkeleton label="Loading the prospect" />}>
        <ProspectDetailView />
      </Suspense>
    </RequirePermission>
  );
}
