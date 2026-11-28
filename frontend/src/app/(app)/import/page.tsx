import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { ImportView } from "./import-view";

export const metadata: Metadata = { title: "Import" };

export default function ImportPage() {
  return (
    <RequirePermission permission="leads.write">
      <ImportView />
    </RequirePermission>
  );
}
