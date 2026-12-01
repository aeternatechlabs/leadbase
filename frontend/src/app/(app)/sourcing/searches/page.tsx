import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { SearchesView } from "./searches-view";

export const metadata: Metadata = { title: "Searches" };

export default function SearchesPage() {
  return (
    <RequirePermission permission="sourcing.manage">
      <SearchesView />
    </RequirePermission>
  );
}
