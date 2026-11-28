import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { TeamsView } from "./teams-view";

export const metadata: Metadata = { title: "Teams" };

export default function TeamsPage() {
  return (
    <RequirePermission permission="users.manage">
      <TeamsView />
    </RequirePermission>
  );
}
