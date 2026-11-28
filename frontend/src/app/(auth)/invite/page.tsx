import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthCard } from "@/components/auth-card";
import { InviteAccept } from "./invite-accept";

export const metadata: Metadata = { title: "Accept invite" };

export default function InvitePage() {
  return (
    <Suspense fallback={<AuthCard title="Accept your invite">{null}</AuthCard>}>
      <InviteAccept />
    </Suspense>
  );
}
