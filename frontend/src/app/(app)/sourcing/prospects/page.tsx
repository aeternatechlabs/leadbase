import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/forbidden";
import { ListSkeleton } from "@/components/list-states";
import { ProspectsView } from "./prospects-view";

export const metadata: Metadata = { title: "Prospects" };

export default function ProspectsPage() {
  return (
    <RequirePermission anyOf={["sourcing.work", "sourcing.manage"]}>
      <Suspense fallback={<ListSkeleton label="Loading prospects" />}>
        <ProspectsView />
      </Suspense>
    </RequirePermission>
  );
}
