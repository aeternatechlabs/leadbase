import type { Metadata } from "next";
import { Suspense } from "react";
import { RequirePermission } from "@/components/forbidden";
import { ListSkeleton } from "@/components/list-states";
import { ContactsView } from "./contacts-view";

export const metadata: Metadata = { title: "Contacts" };

export default function ContactsPage() {
  return (
    <RequirePermission permission="contacts.read">
      <Suspense fallback={<ListSkeleton label="Loading contacts" />}>
        <ContactsView />
      </Suspense>
    </RequirePermission>
  );
}
