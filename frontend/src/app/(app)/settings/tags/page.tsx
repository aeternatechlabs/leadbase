import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { TagsView } from "./tags-view";

export const metadata: Metadata = { title: "Tags" };

export default function TagsPage() {
  return (
    <RequirePermission permission="users.manage">
      <TagsView />
    </RequirePermission>
  );
}
