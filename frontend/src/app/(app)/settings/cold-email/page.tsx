import type { Metadata } from "next";
import { ColdEmail } from "./cold-email";
export const metadata: Metadata = { title: "Cold email" };
export default function Page() {
  return <ColdEmail />;
}
