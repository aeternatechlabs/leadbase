import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { KnowledgeView } from "./knowledge-view";

export const metadata: Metadata = { title: "Knowledge base" };

export default function KnowledgePage() {
  return (
    <RequirePermission permission="knowledge.edit">
      <KnowledgeView />
    </RequirePermission>
  );
}
