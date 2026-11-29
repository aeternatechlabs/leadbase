import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { CallSettingsView } from "./calls-settings-view";

export const metadata: Metadata = { title: "Calls and dialer" };

export default function CallSettingsPage() {
  return (
    <RequirePermission permission="recording_policy.manage">
      <CallSettingsView />
    </RequirePermission>
  );
}
