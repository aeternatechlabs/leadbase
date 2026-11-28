import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { ComplianceView } from "./compliance-view";

export const metadata: Metadata = { title: "Compliance" };

export default function CompliancePage() {
  return (
    <RequirePermission permission="compliance.manage">
      <ComplianceView />
    </RequirePermission>
  );
}
