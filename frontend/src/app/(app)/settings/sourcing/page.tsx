import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { SourcingSettingsView } from "./sourcing-settings-view";

export const metadata: Metadata = { title: "Lead sourcing settings" };

export default function SourcingSettingsPage() {
  return (
    <RequirePermission anyOf={["sourcing.settings", "sourcing.manage"]}>
      <SourcingSettingsView />
    </RequirePermission>
  );
}
