import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/forbidden";
import { ListSkeleton } from "@/components/list-states";
import { InboxView } from "./inbox-view";

export const metadata: Metadata = { title: "Inbox" };

// Static export has no dynamic routes, so the open conversation comes from ?c= (MASTER-PLAN §2).
export default function InboxPage() {
  return (
    <RequirePermission permission="inbox.read">
      <Suspense fallback={<ListSkeleton label="Loading the inbox" />}>
        <InboxView />
      </Suspense>
    </RequirePermission>
  );
}
