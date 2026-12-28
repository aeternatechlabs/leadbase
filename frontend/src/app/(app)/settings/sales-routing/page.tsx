import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { SalesRoutingView } from "./sales-routing-view";

export const metadata: Metadata = { title: "Sales routing" };

export default function SalesRoutingPage() {
  return (
    <RequirePermission permission="users.manage">
      <SalesRoutingView />
    </RequirePermission>
  );
}
