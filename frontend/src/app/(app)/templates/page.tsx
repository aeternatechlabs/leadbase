import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { TemplatesView } from "./templates-view";

export const metadata: Metadata = { title: "Templates" };

export default function TemplatesPage() {
  return (
    <RequirePermission permission="templates.manage">
      <TemplatesView />
    </RequirePermission>
  );
}
