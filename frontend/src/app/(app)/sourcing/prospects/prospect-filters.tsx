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

/** A borderless select trigger, for the view tools beside the filters. */
export const quiet = "border-transparent bg-transparent shadow-none hover:bg-subtle";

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

// A pinned filter has no clear button of its own: its chip in row 3 removes it, so a set
// filter never grows a control and pushes the ones after it to a new place.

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
    <Select value={value} onValueChange={(v) => onChange(v || null)}>
      {/* The trigger keeps its label and width when set; the chip below shows the value, so the
          controls after it never move. */}
      <SelectTrigger
        aria-label={text ? `${label}: ${text}` : label}
        className={cn(control, "w-auto", value && "border-primary text-primary")}
      >
        <span>{label}</span>
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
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
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-label={value ? `${label}: ${value}` : label}
            className={cn("font-normal", value && "border-primary text-primary")}
          >
            {label}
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
    </>
  );
}

const rowGrid = "grid grid-cols-[96px_minmax(0,1fr)] items-center gap-3";

/** The keys the Filters popover sets, cleared together by its Reset. */
const PANEL_FILTERS = [
  "status",
  "minRating",
  "minReviews",
  "phoneType",
  "area",
  "search",
  "from",
  "to",
];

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
    <div className={rowGrid}>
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
      <SelectTrigger id={id} className={cn(control, value && "border-primary text-primary")}>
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
    // The common list anatomy (Linear, Attio, Primer): row 1 says which set (work tabs, and the
    // line on the right), row 2 is the toolbar (search and filters left, borderless view tools
    // right), row 3 the active filters. Only filters carry borders, so the eye finds them first.
    <div className="mb-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b border-border">
        <div role="tablist" aria-label="Work" className="-mb-px flex flex-wrap">
          {workTabs.map(([tid, label, n]) => (
            <button
              key={tid || "all"}
              type="button"
              role="tab"
              aria-selected={tab === tid}
              // A tab click keeps the status filter and the sort (§3.10).
              onClick={() => url.set({ tab: tid || null })}
              className={cn(
                "inline-flex h-9 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 text-13 font-medium transition-colors duration-150",
                tab === tid
                  ? "border-primary text-primary"
                  : "border-transparent text-text-muted hover:text-text",
              )}
            >
              {label}
              {/* A placeholder holds the count's place on the first load, so the tabs don't
                  widen when the numbers arrive. */}
              {/* Room for three digits, so counts up to 999 never change the tab's width. */}
              {n === null || n === undefined ? (
                <span aria-hidden className="h-3 w-[3ch] rounded-sm bg-subtle" />
              ) : (
                <span className="min-w-[3ch] text-left tabular-nums">
                  {n.toLocaleString("en-IN")}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="mb-1 ml-auto flex items-center">
          {/* One select at every width, so the line control never changes shape or place. */}
          {lines.length > 1 ? (
            <Select
              value={line || "all"}
              onValueChange={(v) => url.set({ line: v === "all" ? null : v })}
            >
              <SelectTrigger
                aria-label="Business line"
                className={cn(control, quiet, "w-auto font-medium", line && "text-primary")}
              >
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
          ) : null}
        </div>
      </div>

      {/* Row 2: search and filters left; sort, views and columns right, borderless. */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {/* Wide enough for the whole placeholder; it never shrinks into a clipped hint. */}
          <form role="search" onSubmit={onSearch} className="w-full sm:w-60 sm:shrink-0">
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
                placeholder="Name, phone or website"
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
            <PopoverContent
              align="start"
              className="flex w-[min(400px,calc(100vw-2rem))] flex-col gap-2.5 p-0 pb-4"
            >
              {/* A title bar with Reset, then the filters in two groups split by a rule. */}
              <div className="flex h-11 items-center justify-between border-b border-border px-4">
                <span className="text-13 font-medium text-text">More filters</span>
                {panelCount ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="-mr-2 h-7"
                    onClick={() => url.set(Object.fromEntries(PANEL_FILTERS.map((k) => [k, null])))}
                  >
                    Reset
                  </Button>
                ) : null}
              </div>
              <div className="flex flex-col gap-2.5 px-4 pt-1.5">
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
              </div>
              <div className="mx-4 border-t border-border" />
              <div className="flex flex-col gap-2.5 px-4">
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
                <div className={rowGrid}>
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
              </div>
            </PopoverContent>
          </Popover>
        </div>
        <div className="ml-auto flex items-center gap-1">{end}</div>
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
