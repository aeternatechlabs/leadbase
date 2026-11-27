import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { UsersView } from "./users-view";

export const metadata: Metadata = { title: "Users" };

export default function UsersPage() {
  return (
    <RequirePermission permission="users.manage">
      <UsersView />
    </RequirePermission>
  );
}
