import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { AiSettingsView } from "./ai-view";

export const metadata: Metadata = { title: "AI and WhatsApp" };

export default function AiSettingsPage() {
  return (
    <RequirePermission permission="integrations.manage">
      <AiSettingsView />
    </RequirePermission>
  );
}
