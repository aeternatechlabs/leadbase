import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { HoursView } from "./hours-view";

export const metadata: Metadata = { title: "Hours" };

export default function HoursPage() {
  return (
    <RequirePermission permission="users.manage">
      <HoursView />
    </RequirePermission>
  );
}
