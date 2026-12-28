import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/forbidden";
import { ListSkeleton } from "@/components/list-states";
import { EmployeesView } from "./employees-view";

export const metadata: Metadata = { title: "Employees" };

export default function EmployeesPage() {
  return (
    <RequirePermission permission="sourcing.manage">
      <Suspense fallback={<ListSkeleton label="Loading employees" />}>
        <EmployeesView />
      </Suspense>
    </RequirePermission>
  );
}
