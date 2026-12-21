import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/forbidden";
import { ListSkeleton } from "@/components/list-states";
import { AiCallsView } from "./ai-calls-view";

export const metadata: Metadata = { title: "AI call campaigns" };

export default function AiCallsPage() {
  return (
    <RequirePermission permission="ai_calls.manage">
      <Suspense fallback={<ListSkeleton label="Loading AI calls" />}>
        <AiCallsView />
      </Suspense>
    </RequirePermission>
  );
}
