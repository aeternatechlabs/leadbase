import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/forbidden";
import { ListSkeleton } from "@/components/list-states";
import { AuditView } from "./audit-view";

export const metadata: Metadata = { title: "Audit log" };

export default function AuditPage() {
  return (
    <RequirePermission permission="audit.read">
      <Suspense fallback={<ListSkeleton label="Loading audit log" />}>
        <AuditView />
      </Suspense>
    </RequirePermission>
  );
}
