import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { DailyPlanView } from "./daily-plan-view";

export const metadata: Metadata = { title: "Daily plan" };

export default function DailyPlanPage() {
  return (
    <RequirePermission permission="sourcing.manage">
      <DailyPlanView />
    </RequirePermission>
  );
}
