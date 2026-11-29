import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { IntegrationsView } from "./integrations-view";

export const metadata: Metadata = { title: "Integrations" };

export default function IntegrationsPage() {
  return (
    <RequirePermission permission="integrations.manage">
      <IntegrationsView />
    </RequirePermission>
  );
}
