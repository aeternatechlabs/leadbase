import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/forbidden";
import { ListSkeleton } from "@/components/list-states";
import { LeadDetailView } from "./lead-detail-view";

export const metadata: Metadata = { title: "Lead" };

// Static export has no dynamic routes, so the lead id comes from ?id= (MASTER-PLAN §2).
export default function LeadDetailPage() {
  return (
    <RequirePermission permission="leads.read">
      <Suspense fallback={<ListSkeleton label="Loading the lead" />}>
        <LeadDetailView />
      </Suspense>
    </RequirePermission>
  );
}
