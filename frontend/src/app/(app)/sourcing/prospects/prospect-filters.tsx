"use client";

import {
  phoneTypeLabels,
  phoneTypes,
  prospectStatusLabels,
  prospectStatuses,
  type PhoneType,
  type ProspectStatus,
} from "@leadbase/shared";
import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
} from "@leadbase/ui";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { DateRange, rangeLabel } from "@/components/date-range";

// The Prospects filter bar (11 Dec 2026, §3.10): work tabs and lines, then search, pinned
// filters and the Filters popover, then a chip for every active filter.

type Url = {
  query: string;
  get: (key: string) => string;
  set: (changes: Record<string, string | null>) => void;
  replaceAll: (qs: string) => void;
};

/** The URL key that keeps the Filters popover open, so it survives a reload. */
export const PANEL_KEY = "filters";

/** Kept by Clear all: the tab, the line, the sort and the view. */
const KEPT = ["tab", "line", "sort", "view"];

/** Filters set from a Team performance link: one chip removes them together. */
const LINKED = [
  "act",
  "actBy",
  "actFrom",
  "actTo",
  "pending",
  "pendingBy",
  "attention",
  "attentionTeam",
  "assignedBefore",
  "outcome",
  "reason",
];

/** Chip wording for an `act` link (the Home "Worked today" figure and Team performance). */
const actLabels: Record<string, string> = {
  assigned: "Assigned",
  worked: "Worked",
  interested: "Interested",
  callback: "Callback",
  closed: "Closed",
  unreachable: "Unreachable",
  converted: "Converted",
  recycled: "Recycled",
};

const websiteLabels: Record<string, string> = { yes: "Yes", no: "No" };
const ratings = ["3", "3.5", "4", "4.5"];
const reviews = ["10", "50", "100", "500"];

export type LineChip = { id: string; name: string; count: number | undefined };

/** The query without the popover's open state (and any other keys given), for the API. */
export function withoutPanel(query: string, drop: string[] = []): string {
  const p = new URLSearchParams(query);
  for (const k of [PANEL_KEY, ...drop]) p.delete(k);
  return p.toString();
}

const control = "h-8 whitespace-nowrap";

/** A text filter that commits on Enter or blur and empties when the URL value is cleared. */
function TextFilter({
  id,
  value,
  onCommit,
  className,
  placeholder,
}: {
  id: string;
  value: string;
  onCommit: (v: string | null) => void;
  className?: string;
  placeholder?: string;
}) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setText(value);
  }
  const commit = () => {
    if (text.trim() !== value) onCommit(text.trim() || null);
  };
  return (
    <Input
      id={id}
      value={text}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        }
      }}
      className={cn("h-8", className)}
    />
  );
}

/** A pinned filter's clear button, shown only while it is set. */
function ClearButton({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={`Clear ${label}`}
      onClick={onClear}
      className="-ml-1.5 size-8"
    >
      <X aria-hidden />
    </Button>
  );
}

function PinnedSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string | null) => void;
}) {
  const text = options.find((o) => o.value === value)?.label;
  return (
    <span className="flex items-center">
      <Select value={value} onValueChange={(v) => onChange(v || null)}>
        <SelectTrigger
          aria-label={text ? `${label}: ${text}` : label}
          className={cn(control, "w-auto max-w-64", value && "border-primary text-primary")}
        >
          <span>{text ? `${label}: ${text}` : label}</span>
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {value ? <ClearButton label={label} onClear={() => onChange(null)} /> : null}
    </span>
  );
}

function PinnedText({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string | null) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <span className="flex items-center">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className={cn("max-w-64 font-normal", value && "border-primary text-primary")}
          >
            <span className="truncate">{value ? `${label}: ${value}` : label}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-64">
          <label htmlFor={id} className="mb-1 block text-13 font-medium text-text">
            {label}
          </label>
          <TextFilter
            id={id}
            value={value}
            placeholder="e.g. Cafe"
            onCommit={(v) => {
              onChange(v);
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
      {value ? <ClearButton label={label} onClear={() => onChange(null)} /> : null}
    </span>
  );
}

/** One label/value row of the Filters popover. */
function Row({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-3">
      <label htmlFor={htmlFor} className="text-13 text-text-muted">
        {label}
      </label>
      {children}
    </div>
  );
}

function RowSelect({
  id,
  value,
  any,
  options,
  onChange,
}: {
  id: string;
  value: string;
  any: string;
  options: { value: string; label: string }[];
  onChange: (v: string | null) => void;
}) {
  return (
    <Select value={value || "any"} onValueChange={(v) => onChange(v === "any" ? null : v)}>
      <SelectTrigger id={id} className={control}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="any">{any}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function ProspectFilterBar({
  url,
  tabs,
  lines,
  linesTotal,
  canManage,
  agents,
  searches,
  end,
}: {
  url: Url;
  tabs: Partial<Record<"all" | "to_call" | "retry" | "follow_ups" | "closed", number | null>>;
  /** The user's lines with counts; the line control shows only when there are two or more */
  lines: LineChip[];
  linesTotal: number | undefined;
  canManage: boolean;
  agents: { id: string; name: string }[];
  searches: { id: string; name: string }[];
  /** Sort, Views and Columns */
  end: ReactNode;
}) {
  const id = useId();
  const tab = url.get("tab");
  const line = url.get("line");
  const q = url.get("q");
  const [search, setSearch] = useState(q);
  const [seenQ, setSeenQ] = useState(q);
  if (seenQ !== q) {
    setSeenQ(q);
    setSearch(q);
  }
  const statusShown = tab === "" || tab === "closed";
  const statusOptions = (tab === "closed" ? (["closed", "converted"] as const) : prospectStatuses)
    .filter((s): s is ProspectStatus => s in prospectStatusLabels)
    .map((s) => ({ value: s, label: prospectStatusLabels[s] }));
  const owners = [
    { value: "none", label: "Unassigned" },
    ...[...agents]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((a) => ({ value: a.id, label: a.name })),
  ];
  const searchName = (sid: string) => searches.find((s) => s.id === sid)?.name ?? "Saved search";

  // Every popover filter counted once; the imported range is one filter (§3.10).
  const panelFilters = [
    url.get("phoneType"),
    url.get("minRating"),
    url.get("minReviews"),
    url.get("area"),
    canManage ? url.get("search") : "",
    url.get("from") || url.get("to"),
    statusShown ? url.get("status") : "",
  ];
  const panelCount = panelFilters.filter(Boolean).length;
  const open = url.get(PANEL_KEY) === "open";

  // The chips: one per active filter, each removing only itself.
  const chips: { key: string; label: string; clear: Record<string, null> }[] = [];
  const chip = (key: string, label: string, keys: string[] = [key]) => {
    chips.push({ key, label, clear: Object.fromEntries(keys.map((k) => [k, null])) });
  };
  if (q) chip("q", `Search: ${q}`);
  if (url.get("website"))
    chip("website", `Own website: ${websiteLabels[url.get("website")] ?? ""}`);
  if (url.get("category")) chip("category", `Category: ${url.get("category")}`);
  if (canManage && url.get("owner"))
    chip("owner", `Owner: ${owners.find((o) => o.value === url.get("owner"))?.label ?? "Someone"}`);
  if (url.get("phoneType"))
    chip(
      "phoneType",
      `Phone type: ${phoneTypeLabels[url.get("phoneType") as PhoneType] ?? url.get("phoneType")}`,
    );
  if (url.get("minRating"))
    chip("minRating", `Rating: ${Number(url.get("minRating")).toFixed(1)} and up`);
  if (url.get("minReviews")) chip("minReviews", `Reviews: ${url.get("minReviews")} or more`);
  if (url.get("area")) chip("area", `Area: ${url.get("area")}`);
  if (canManage && url.get("search"))
    chip("search", `Saved search: ${searchName(url.get("search"))}`);
  if (url.get("from") || url.get("to"))
    chip(
      "imported",
      `Imported: ${rangeLabel(url.get("from") || url.get("to"), url.get("to") || url.get("from"))}`,
      ["from", "to"],
    );
  if (statusShown && url.get("status"))
    chip(
      "status",
      `Status: ${url
        .get("status")
        .split(",")
        .map((s) => prospectStatusLabels[s as ProspectStatus] ?? s)
        .join(", ")}`,
    );
  if (url.get("next"))
    chip("next", url.get("next") === "overdue" ? "Next step: overdue" : "Next step: due today");
  const act = url.get("act");
  const onlyAct = LINKED.every((k) => k.startsWith("act") || !url.get(k));
  if (act && onlyAct && url.get("actFrom") && url.get("actTo"))
    chip(
      "linked",
      `${actLabels[act] ?? "Worked"}: ${rangeLabel(url.get("actFrom"), url.get("actTo"))}`,
      LINKED,
    );
  else if (LINKED.some((k) => url.get(k))) chip("linked", "From Team performance", LINKED);

  function clearAll() {
    const kept = new URLSearchParams();
    for (const k of KEPT) if (url.get(k)) kept.set(k, url.get(k));
    url.replaceAll(kept.toString());
  }

  function onSearch(e: FormEvent) {
    e.preventDefault();
    url.set({ q: search.trim() || null });
  }

  const workTabs = [
    ["", "All", tabs.all],
    ["to_call", "To call", tabs.to_call],
    ["retry", "Retry", tabs.retry],
    ["follow_ups", "Follow-ups", tabs.follow_ups],
    ["closed", "Done", tabs.closed],
  ] as const;
  const lineChoices = [{ id: "", name: "All lines", count: linesTotal }, ...lines];

  return (
    // A container, so the line control's layout follows the bar's width (not the viewport,
    // which includes the sidebar) and never moves when the tab counts change.
    <div className="@container mb-4 flex flex-col gap-3">
      {/* Row 1: work tabs, and the line control when the user works more than one line. */}
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Work" className="flex flex-wrap gap-1">
          {workTabs.map(([tid, label, n]) => (
            <button
              key={tid || "all"}
              type="button"
              role="tab"
              aria-selected={tab === tid}
              // A tab click keeps the status filter and the sort (§3.10).
              onClick={() => url.set({ tab: tid || null })}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-input px-3 text-13 font-medium transition-colors duration-150",
                tab === tid ? "bg-primary-tint text-primary" : "text-text-muted hover:bg-subtle",
              )}
            >
              {label}
              {n === null || n === undefined ? null : (
                <span className="tabular-nums">{n.toLocaleString("en-IN")}</span>
              )}
            </button>
          ))}
        </div>
        {lines.length > 1 ? (
          <>
            <div
              role="group"
              aria-label="Business line"
              className="ml-auto hidden shrink-0 rounded-input border border-border-control p-0.5 @6xl:inline-flex"
            >
              {lineChoices.map((l) => (
                <button
                  key={l.id || "all"}
                  type="button"
                  aria-pressed={line === l.id}
                  onClick={() => url.set({ line: l.id || null })}
                  className={cn(
                    "inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-[calc(var(--radius-input)-2px)] px-2.5 text-13",
                    line === l.id ? "bg-primary text-on-primary" : "text-text hover:bg-subtle",
                  )}
                >
                  {l.name}
                  {l.count === undefined ? null : (
                    <span className="tabular-nums opacity-80">
                      {l.count.toLocaleString("en-IN")}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <div className="ml-auto @6xl:hidden">
              <Select
                value={line || "all"}
                onValueChange={(v) => url.set({ line: v === "all" ? null : v })}
              >
                <SelectTrigger aria-label="Business line" className={cn(control, "w-auto")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {lineChoices.map((l) => (
                    <SelectItem key={l.id || "all"} value={l.id || "all"}>
                      {l.name}
                      {l.count === undefined ? "" : ` (${l.count.toLocaleString("en-IN")})`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </>
        ) : null}
      </div>

      {/* Row 2: search, pinned filters and the Filters popover; sort, views, columns right. */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {/* Wide enough for the whole placeholder; it never shrinks into a clipped hint. */}
          <form role="search" onSubmit={onSearch} className="w-full sm:w-72 sm:shrink-0">
            <label htmlFor={`${id}-q`} className="sr-only">
              Search prospects
            </label>
            <div className="relative">
              <Search aria-hidden className="absolute left-2.5 top-2 size-4 text-text-muted" />
              <Input
                id={`${id}-q`}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, phone or website"
                className="h-8 w-full pl-8"
              />
            </div>
          </form>
          <PinnedSelect
            label="Own website"
            value={url.get("website")}
            options={[
              { value: "yes", label: "Yes" },
              { value: "no", label: "No" },
            ]}
            onChange={(v) => url.set({ website: v })}
          />
          <PinnedText
            label="Category"
            value={url.get("category")}
            onChange={(v) => url.set({ category: v })}
          />
          {canManage ? (
            <PinnedSelect
              label="Owner"
              value={url.get("owner")}
              options={owners}
              onChange={(v) => url.set({ owner: v })}
            />
          ) : null}
          <Popover open={open} onOpenChange={(o) => url.set({ [PANEL_KEY]: o ? "open" : null })}>
            <PopoverTrigger asChild>
              <Button type="button" variant="secondary" size="sm" className="font-normal">
                <SlidersHorizontal aria-hidden />
                Filters
                {panelCount ? (
                  <span className="tabular-nums" aria-label={`${String(panelCount)} set`}>
                    · {panelCount}
                  </span>
                ) : null}
              </Button>
            </PopoverTrigger>
            <PopoverContent className="flex w-[min(480px,calc(100vw-2rem))] flex-col gap-3 p-4">
              <Row label="Phone type" htmlFor={`${id}-phone`}>
                <RowSelect
                  id={`${id}-phone`}
                  value={url.get("phoneType")}
                  any="Any phone type"
                  options={phoneTypes.map((t) => ({ value: t, label: phoneTypeLabels[t] }))}
                  onChange={(v) => url.set({ phoneType: v })}
                />
              </Row>
              <Row label="Rating" htmlFor={`${id}-rating`}>
                <RowSelect
                  id={`${id}-rating`}
                  value={url.get("minRating")}
                  any="Any rating"
                  options={ratings.map((r) => ({
                    value: r,
                    label: `${Number(r).toFixed(1)} and up`,
                  }))}
                  onChange={(v) => url.set({ minRating: v })}
                />
              </Row>
              <Row label="Reviews" htmlFor={`${id}-reviews`}>
                <RowSelect
                  id={`${id}-reviews`}
                  value={url.get("minReviews")}
                  any="Any number"
                  options={reviews.map((r) => ({ value: r, label: `${r} or more` }))}
                  onChange={(v) => url.set({ minReviews: v })}
                />
              </Row>
              <Row label="Area" htmlFor={`${id}-area`}>
                <TextFilter
                  id={`${id}-area`}
                  value={url.get("area")}
                  placeholder="Area or pincode"
                  onCommit={(v) => url.set({ area: v })}
                />
              </Row>
              {canManage ? (
                <Row label="Saved search" htmlFor={`${id}-search`}>
                  <RowSelect
                    id={`${id}-search`}
                    value={url.get("search")}
                    any="Any saved search"
                    options={searches.map((s) => ({ value: s.id, label: s.name }))}
                    onChange={(v) => url.set({ search: v })}
                  />
                </Row>
              ) : null}
              <div className="grid grid-cols-[120px_minmax(0,1fr)] items-center gap-3">
                <span className="text-13 text-text-muted">Imported</span>
                <DateRange
                  label="Imported"
                  from={url.get("from")}
                  to={url.get("to")}
                  onChange={(r) => url.set(r)}
                  className="justify-start"
                />
              </div>
              {statusShown ? (
                <Row label="Status" htmlFor={`${id}-status`}>
                  <RowSelect
                    id={`${id}-status`}
                    value={url.get("status")}
                    any="Any status"
                    options={statusOptions}
                    onChange={(v) => url.set({ status: v })}
                  />
                </Row>
              ) : null}
            </PopoverContent>
          </Popover>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">{end}</div>
      </div>

      {/* Row 3: only when something non-default is set. */}
      {chips.length ? (
        <ul aria-label="Active filters" className="flex flex-wrap items-center gap-2">
          {chips.map((c) => (
            <li key={c.key}>
              <span className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-subtle pl-2.5 pr-1 text-13 text-text">
                {c.label}
                <button
                  type="button"
                  aria-label={`Remove ${c.label}`}
                  onClick={() => url.set(c.clear)}
                  className="inline-flex size-5 items-center justify-center rounded-full text-text-muted hover:bg-border hover:text-text"
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              </span>
            </li>
          ))}
          <li>
            <Button type="button" variant="ghost" size="sm" onClick={clearAll}>
              Clear all
            </Button>
          </li>
        </ul>
      ) : null}
    </div>
  );
}
