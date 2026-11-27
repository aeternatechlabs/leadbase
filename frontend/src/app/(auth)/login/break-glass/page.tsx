import type { Metadata } from "next";
import { BreakGlassForm } from "./break-glass-form";

export const metadata: Metadata = { title: "Emergency admin access" };

export default function BreakGlassPage() {
  return <BreakGlassForm />;
}
