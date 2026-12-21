import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { CampaignHistoryView } from "./campaigns-view";

export const metadata: Metadata = { title: "Campaigns" };

export default function CampaignHistoryPage() {
  return (
    <RequirePermission permission="sourcing.manage">
      <CampaignHistoryView />
    </RequirePermission>
  );
}
