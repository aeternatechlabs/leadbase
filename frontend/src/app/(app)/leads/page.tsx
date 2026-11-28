import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/forbidden";
import { ListSkeleton } from "@/components/list-states";
import { LeadsView } from "./leads-view";

export const metadata: Metadata = { title: "Leads" };

export default function LeadsPage() {
  return (
    <RequirePermission permission="leads.read">
      <Suspense fallback={<ListSkeleton label="Loading leads" />}>
        <LeadsView />
      </Suspense>
    </RequirePermission>
  );
}
