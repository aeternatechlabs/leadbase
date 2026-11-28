import { cn } from "@leadbase/ui";
import { CircleAlert, Info } from "lucide-react";
import type { ReactNode } from "react";

export function InlineAlert({
  tone = "danger",
  children,
  className,
}: {
  tone?: "danger" | "info";
  children: ReactNode;
  className?: string;
}) {
  const Icon = tone === "danger" ? CircleAlert : Info;
  return (
    <div
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "flex gap-2.5 rounded-input px-3 py-2.5 text-13",
        tone === "danger" ? "bg-danger-tint text-danger" : "bg-info-tint text-info",
        className,
      )}
    >
      <Icon aria-hidden className="mt-px size-4 shrink-0" />
      <div>{children}</div>
    </div>
  );
}
