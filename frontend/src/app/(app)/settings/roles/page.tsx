import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { RolesView } from "./roles-view";

export const metadata: Metadata = { title: "Roles" };

export default function RolesPage() {
  return (
    <RequirePermission permission="users.manage">
      <RolesView />
    </RequirePermission>
  );
}
