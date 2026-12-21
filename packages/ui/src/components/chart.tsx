"use client";

import type { CSSProperties, ComponentProps, ReactElement, ReactNode } from "react";
import { createContext, useContext, useId, useMemo } from "react";
import * as RechartsPrimitive from "recharts";
import { cn } from "../lib/cn";

// shadcn/ui chart primitives (https://ui.shadcn.com/docs/components/chart) built on Recharts.
// Colours come from the Leadbase theme tokens --lb-chart-1..5, so charts follow the design system.

export type ChartConfig = Record<
  string,
  {
    label?: ReactNode;
    color?: string;
  }
>;

const ChartContext = createContext<{ config: ChartConfig } | null>(null);

function useChart() {
  const ctx = useContext(ChartContext);
  if (!ctx) throw new Error("useChart must be used within a <ChartContainer />");
  return ctx;
}

export function ChartContainer({
  id,
  className,
  children,
  config,
  ...props
}: ComponentProps<"div"> & {
  config: ChartConfig;
  children: ReactElement | ReactElement[];
}) {
  const uniqueId = useId();
  const chartId = `chart-${id ?? uniqueId.replace(/:/g, "")}`;
  const style = useMemo(() => {
    const vars: CSSProperties = {};
    for (const [key, item] of Object.entries(config)) {
      if (item.color) Object.assign(vars, { [`--color-${key}`]: item.color });
    }
    return vars;
  }, [config]);
  return (
    <ChartContext.Provider value={{ config }}>
      <div
        data-slot="chart"
        data-chart={chartId}
        style={style}
        className={cn(
          "flex aspect-video justify-center text-xs [&_.recharts-cartesian-axis-tick_text]:fill-text-muted [&_.recharts-cartesian-grid_line]:stroke-border [&_.recharts-cartesian-grid_line[stroke='#ccc']]:stroke-border [&_.recharts-surface]:overflow-visible",
          className,
        )}
        {...props}
      >
        <RechartsPrimitive.ResponsiveContainer width="100%" height="100%">
          {children}
        </RechartsPrimitive.ResponsiveContainer>
      </div>
    </ChartContext.Provider>
  );
}

export const ChartTooltip = RechartsPrimitive.Tooltip;
export const ChartLegend = RechartsPrimitive.Legend;

export type ChartTooltipItem = {
  name?: string | number;
  dataKey?: string | number;
  value?: unknown;
  color?: string;
};

/** Safe display text for an unknown tooltip value. */
function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value == null) return "";
  return JSON.stringify(value);
}

export function ChartTooltipContent({
  active,
  payload,
  label,
  labelFormatter,
  formatter,
  hideLabel,
  className,
}: {
  active?: boolean;
  payload?: ChartTooltipItem[];
  label?: unknown;
  className?: string;
  hideLabel?: boolean;
  labelFormatter?: (value: unknown) => ReactNode;
  formatter?: (value: unknown, name: string) => ReactNode;
}) {
  const { config } = useChart();
  if (!active || !payload?.length) return null;
  const first = payload[0];
  const key = String(first?.name ?? first?.dataKey ?? "");
  const title = config[key]?.label ?? label;
  return (
    <div
      className={cn(
        "grid min-w-32 gap-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-xs shadow-popover",
        className,
      )}
    >
      {!hideLabel && title !== undefined && title !== null ? (
        <div className="font-medium text-text">
          {labelFormatter ? labelFormatter(label ?? title) : textOf(label ?? title)}
        </div>
      ) : null}
      {payload.map((item: ChartTooltipItem, i: number) => {
        const itemKey = String(item.name ?? item.dataKey ?? "");
        const itemConfig = config[itemKey];
        return (
          <div key={`${itemKey}-${String(i)}`} className="flex items-center gap-2">
            <span
              aria-hidden
              className="size-2.5 shrink-0 rounded-xs"
              style={{ backgroundColor: item.color ?? itemConfig?.color ?? "var(--lb-primary)" }}
            />
            <span className="text-text-muted">{itemConfig?.label ?? itemKey}</span>
            <span className="ml-auto font-medium tabular-nums text-text">
              {formatter
                ? formatter(item.value, itemKey)
                : typeof item.value === "number"
                  ? item.value.toLocaleString("en-IN")
                  : textOf(item.value)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function ChartLegendContent({
  payload,
  className,
}: {
  payload?: { value?: string; color?: string; dataKey?: string | number }[];
  className?: string;
}) {
  const { config } = useChart();
  if (!payload?.length) return null;
  return (
    <ul className={cn("flex flex-wrap items-center justify-center gap-4 pt-2", className)}>
      {payload.map((item) => {
        const key = String(item.dataKey ?? item.value ?? "");
        const label = config[key]?.label ?? item.value ?? key;
        return (
          <li key={key} className="flex items-center gap-1.5 text-xs text-text-muted">
            <span
              aria-hidden
              className="size-2.5 rounded-xs"
              style={{ backgroundColor: item.color ?? config[key]?.color ?? "var(--lb-primary)" }}
            />
            {label}
          </li>
        );
      })}
    </ul>
  );
}

export { RechartsPrimitive };
