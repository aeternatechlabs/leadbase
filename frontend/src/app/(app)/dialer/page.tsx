import type { Metadata } from "next";
import { RequirePermission } from "@/components/forbidden";
import { DialerView } from "./dialer-view";

export const metadata: Metadata = { title: "Dialer" };

export default function DialerPage() {
  return (
    <RequirePermission permission="dialer.use">
      <DialerView />
    </RequirePermission>
  );
}
