import { cn } from "../lib/cn";

export function BudgetMeter({ label, spent, cap }: { label: string; spent: number; cap: number }) {
  if (!Number.isFinite(spent) || !Number.isFinite(cap) || cap <= 0) return null;
  const percent = Math.max(0, (spent / cap) * 100);
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.min(100, Math.round(percent))}
      aria-valuetext={`${Math.round(percent)}% of budget used`}
      className="h-2.5 overflow-hidden rounded-full bg-muted"
    >
      <div
        className={cn(
          "h-full rounded-full motion-safe:transition-[width] motion-safe:duration-200",
          percent >= 100 ? "bg-danger" : percent >= 85 ? "bg-warning" : "bg-primary",
        )}
        style={{ width: `${Math.min(100, percent)}%` }}
      />
    </div>
  );
}
