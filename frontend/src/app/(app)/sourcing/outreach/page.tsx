import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { OutreachView } from "./outreach-view";

export const metadata: Metadata = { title: "Outreach report" };

export default function OutreachPage() {
  return (
    <RequirePermission permission="sourcing.manage" scope="all">
      <OutreachView />
    </RequirePermission>
  );
}
