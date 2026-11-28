import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/forbidden";
import { ListSkeleton } from "@/components/list-states";
import { ContactDetailView } from "./contact-detail-view";

export const metadata: Metadata = { title: "Contact" };

// Static export has no dynamic routes, so the contact id comes from ?id= (MASTER-PLAN §2).
export default function ContactDetailPage() {
  return (
    <RequirePermission permission="contacts.read">
      <Suspense fallback={<ListSkeleton label="Loading the contact" />}>
        <ContactDetailView />
      </Suspense>
    </RequirePermission>
  );
}
