import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { LegacyAutomationView } from "./legacy-view";

export const metadata: Metadata = { title: "Legacy automation administration" };

export default function LegacyAutomationPage() {
  return (
    <RequirePermission anyOf={["sourcing.settings"]}>
      <LegacyAutomationView />
    </RequirePermission>
  );
}
