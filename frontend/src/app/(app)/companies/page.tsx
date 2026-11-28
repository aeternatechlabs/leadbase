import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/forbidden";
import { ListSkeleton } from "@/components/list-states";
import { CompaniesView } from "./companies-view";

export const metadata: Metadata = { title: "Companies" };

export default function CompaniesPage() {
  return (
    <RequirePermission permission="contacts.read">
      <Suspense fallback={<ListSkeleton label="Loading companies" />}>
        <CompaniesView />
      </Suspense>
    </RequirePermission>
  );
}
