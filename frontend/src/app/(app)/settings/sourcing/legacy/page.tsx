import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = { title: "Legacy automation administration" };

export default function LegacyAutomationPage() {
  redirect("/settings/sourcing/?section=sources");
}
