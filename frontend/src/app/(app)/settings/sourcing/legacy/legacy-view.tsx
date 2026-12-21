"use client";

import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/app-shell";
import { PolicyEditor } from "../../../sourcing/b2b";

// Legacy automation administration (blueprint 17 Dec 2026): strict sourcing controls live here,
// apart from the everyday Lead sourcing settings.
export function LegacyAutomationView() {
  return (
    <>
      <Link
        href="/settings/sourcing/"
        className="mb-3 inline-flex items-center gap-1 text-13 text-primary hover:underline"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Lead sourcing settings
      </Link>
      <PageHeader
        title="Legacy automation administration"
        description="Strict B2B controls, provider rates, territories, role aliases and approvals."
      />
      <PolicyEditor defaultOpen />
    </>
  );
}
