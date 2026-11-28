import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/forbidden";
import { ListSkeleton } from "@/components/list-states";
import { CompanyDetailView } from "./company-detail-view";

export const metadata: Metadata = { title: "Company" };

// Static export has no dynamic routes, so the company id comes from ?id= (MASTER-PLAN §2).
export default function CompanyDetailPage() {
  return (
    <RequirePermission permission="contacts.read">
      <Suspense fallback={<ListSkeleton label="Loading the company" />}>
        <CompanyDetailView />
      </Suspense>
    </RequirePermission>
  );
}
