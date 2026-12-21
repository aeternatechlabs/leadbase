import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { OverviewView } from "./overview-view";

export const metadata: Metadata = { title: "Sourcing overview" };

export default function LeadGenerationOverviewPage() {
  return (
    <RequirePermission permission="sourcing.manage">
      <OverviewView />
    </RequirePermission>
  );
}
