"use client";

import { advancedSourcingEnabled } from "@/lib/sourcing-mode";

import {
  states,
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
  CheckLabel,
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

const control = "h-9 whitespace-nowrap";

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
      className={cn("h-9", className)}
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
        data-active={Boolean(value)}
        className={cn(control, "w-auto max-w-36 overflow-hidden")}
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
            variant="filter"
            size="sm"
            data-active={Boolean(value)}
            aria-label={value ? `${label}: ${value}` : label}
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

/** The business line control: one select, so it keeps its shape and place at every width. */
function LinePicker({
  value,
  lines,
  total,
  onChange,
}: {
  value: string;
  lines: LineChip[];
  total: number | undefined;
  onChange: (v: string | null) => void;
}) {
  if (lines.length < 2) return null;
  const choices = [{ id: "", name: "All lines", count: total }, ...lines];
  return (
    <Select value={value || "all"} onValueChange={(v) => onChange(v === "all" ? null : v)}>
      <SelectTrigger
        aria-label="Business line"
        className={cn(control, "w-auto max-w-full font-medium")}
        data-active={Boolean(value)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {choices.map((l) => (
          <SelectItem key={l.id || "all"} value={l.id || "all"}>
            {l.name}
            {l.count === undefined ? "" : ` (${l.count.toLocaleString("en-IN")})`}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const rowGrid = "grid grid-cols-[96px_minmax(0,1fr)] items-center gap-3";

/** The keys the Filters popover sets, cleared together by its Reset. */
const PANEL_FILTERS = [
  "status",
  "minRating",
  "minReviews",
  "phoneType",
  "states",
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
      <SelectTrigger id={id} className={control} data-active={Boolean(value)}>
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
  playerCoach,
  startsInPersonalQueue,
  personalView,
  agents,
  searches,
  end,
}: {
  url: Url;
  tabs: Partial<
    Record<
      | "all"
      | "to_call"
      | "my_work"
      | "unassigned"
      | "awaiting"
      | "retry"
      | "follow_ups"
      | "converted"
      | "closed"
      | "history",
      number | null
    >
  >;
  /** The user's lines with counts; the line control shows only when there are two or more */
  lines: LineChip[];
  linesTotal: number | undefined;
  canManage: boolean;
  playerCoach: boolean;
  startsInPersonalQueue: boolean;
  personalView: boolean;
  agents: { id: string; name: string }[];
  searches: { id: string; name: string }[];
  /** Sort, Views and Columns */
  end: ReactNode;
}) {
  const id = useId();
  const tab =
    playerCoach && startsInPersonalQueue
      ? "my_work"
      : url.get("tab") || (canManage && !playerCoach ? "" : "my_work");
  const line = url.get("line");
  const q = url.get("q");
  const [search, setSearch] = useState(q);
  const [expanded, setExpanded] = useState(false);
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
    url.get("states"),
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
  if (url.get("sourceMode")) chip("sourceMode", "Source · " + url.get("sourceMode"));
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
  if (url.get("states"))
    chip(
      "states",
      url
        .get("states")
        .split(",")
        .map((c) => states[c as keyof typeof states] ?? "Unknown state")
        .join(", "),
    );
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

  const personalTabs: readonly (readonly [string, string, number | null | undefined])[] = [
    ["my_work", "My prospects", tabs.my_work],
    ["awaiting", "Untouched", tabs.awaiting],
    ["retry", "Retry", tabs.retry],
    ["follow_ups", "Follow-up", tabs.follow_ups],
    ["history", "History", tabs.history],
  ];
  const teamTabs: readonly (readonly [string, string, number | null | undefined])[] = [
    ["", "All", tabs.all],
    ["unassigned", "Unassigned", tabs.unassigned],
    ["awaiting", "Untouched", tabs.awaiting],
    ["retry", "Retry", tabs.retry],
    ["follow_ups", "Follow-up", tabs.follow_ups],
    ["converted", "Converted", tabs.converted],
    ["closed", "Closed", tabs.closed],
  ];
  const workTabs = canManage
    ? playerCoach && personalView
      ? personalTabs
      : teamTabs
    : personalTabs;

  return (
    <div className="@container mb-3 flex flex-col gap-2 sm:mb-4 sm:gap-3 sm:rounded-card sm:border sm:border-border sm:bg-surface sm:p-3">
      {/* Use one work selector whenever the full tab row would compete with the line picker. */}
      <div className="flex flex-wrap items-center justify-between gap-2 sm:border-b sm:border-border sm:pb-3 @min-[880px]:pb-0">
        {playerCoach ? (
          <div
            className="flex rounded-input border border-border p-1"
            role="group"
            aria-label="Prospect scope"
          >
            <button
              type="button"
              aria-pressed={personalView}
              onClick={() => url.set({ view: "mine", tab: "my_work", status: null, page: null })}
              className={cn(
                "rounded-sm px-3 py-1.5 text-13 font-medium",
                personalView
                  ? "bg-primary text-primary-foreground"
                  : "text-text-muted hover:text-text",
              )}
            >
              My prospects
            </button>
            <button
              type="button"
              aria-pressed={!personalView}
              onClick={() => url.set({ view: "team", tab: null, status: null, page: null })}
              className={cn(
                "rounded-sm px-3 py-1.5 text-13 font-medium",
                !personalView
                  ? "bg-primary text-primary-foreground"
                  : "text-text-muted hover:text-text",
              )}
            >
              Team prospects
            </button>
          </div>
        ) : null}
        <div className="min-w-0 flex-[1_1_9rem] @min-[880px]:hidden">
          <Select
            value={tab || "all"}
            onValueChange={(v) => url.set({ tab: v === "all" ? null : v })}
          >
            <SelectTrigger aria-label="Work queue" className="font-medium @min-[480px]:max-w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {workTabs.map(([key, label, count]) => (
                <SelectItem key={key || "all"} value={key || "all"}>
                  {label} ({count?.toLocaleString("en-IN") ?? "..."})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div
          role="tablist"
          aria-label="Work"
          className="-mb-px hidden min-w-0 flex-wrap @min-[880px]:flex"
        >
          {workTabs.map(([tid, label, n]) => (
            <button
              key={tid || "all"}
              type="button"
              role="tab"
              aria-selected={tab === tid}
              // A tab click keeps the status filter and the sort (§3.10).
              onClick={() => url.set({ tab: tid || null })}
              className={cn(
                "inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors duration-150",
                tab === tid
                  ? "border-primary text-primary"
                  : "border-transparent text-text-muted hover:text-text",
              )}
            >
              {label}
              {n === null || n === undefined ? (
                <span aria-hidden className="h-3 w-[3ch] rounded-sm bg-subtle" />
              ) : (
                <span className="rounded-sm bg-subtle px-1.5 text-13 tabular-nums">
                  {n.toLocaleString("en-IN")}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="min-w-0 max-w-full @min-[880px]:mb-2">
          <LinePicker
            value={line}
            lines={lines}
            total={linesTotal}
            onChange={(v) => url.set({ line: v })}
          />
        </div>
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <form
            role="search"
            onSubmit={onSearch}
            className="min-w-0 flex-[1_1_16rem] @min-[720px]:max-w-sm"
          >
            <label htmlFor={`${id}-q`} className="sr-only">
              Search prospects
            </label>
            <div className="relative">
              <Search
                aria-hidden
                className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted"
              />
              <Input
                id={`${id}-q`}
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name, phone or website"
                className="h-9 w-full pl-9"
              />
            </div>
          </form>
          <div
            id={id + "-tools"}
            className={cn(
              "min-w-0 flex-wrap items-center gap-2 @min-[600px]:flex [&>button]:max-w-full",
              expanded ? "flex" : "hidden",
            )}
          >
            {end}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            variant="filter"
            size="sm"
            aria-expanded={expanded}
            aria-controls={id + "-tools " + id + "-quick"}
            className="@min-[600px]:hidden"
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "Hide options" : "View options"}
          </Button>
          <div
            id={id + "-quick"}
            className={cn(
              "flex-wrap items-center gap-2.5 @min-[600px]:contents",
              expanded ? "contents" : "hidden",
            )}
          >
            {advancedSourcingEnabled ? (
              <PinnedSelect
                label="Source"
                value={url.get("sourceMode")}
                options={[
                  { value: "maps", label: "Maps" },
                  { value: "strict", label: "Strict B2B" },
                  { value: "confirmed", label: "Confirmed B2B" },
                ]}
                onChange={(v) => url.set({ sourceMode: v })}
              />
            ) : null}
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
          </div>
          <Popover open={open} onOpenChange={(o) => url.set({ [PANEL_KEY]: o ? "open" : null })}>
            <PopoverTrigger asChild>
              <Button type="button" variant="filter" size="sm" data-active={panelCount > 0}>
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
              collisionPadding={12}
              className="flex max-h-[var(--radix-popover-content-available-height)] w-[min(440px,calc(100vw-2rem))] flex-col gap-4 overflow-y-auto overscroll-contain p-0 pb-5 [&>*]:shrink-0"
            >
              {/* A title bar with Reset, then the filters in two groups split by a rule. */}
              <div className="sticky top-0 z-10 flex h-14 items-center justify-between border-b border-border bg-surface px-5">
                <span className="text-base font-semibold text-text">More filters</span>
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
              <div className="flex flex-col gap-3 px-5 pt-1.5">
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
                <StateFilter url={url} />
                <Row label="City or area" htmlFor={`${id}-area`}>
                  <TextFilter
                    id={`${id}-area`}
                    value={url.get("area")}
                    placeholder="Area or pincode"
                    onCommit={(v) => url.set({ area: v })}
                  />
                </Row>
              </div>
              <div className="mx-4 border-t border-border" />
              <div className="flex flex-col gap-3 px-5">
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
      </div>

      {/* Row 4: the active filters, only when something non-default is set. */}
      {chips.length ? (
        <ul aria-label="Active filters" className="flex flex-wrap items-center gap-2 px-1">
          {chips.map((c) => (
            <li key={c.key}>
              <span className="inline-flex min-h-8 items-center gap-2 rounded-input py-1 [overflow-wrap:anywhere] border border-border bg-subtle pl-2.5 pr-1 text-13 text-text">
                {c.label}
                <button
                  type="button"
                  aria-label={`Remove ${c.label}`}
                  onClick={() => url.set(c.clear)}
                  className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-text-muted hover:bg-border hover:text-text"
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

function StateFilter({ url }: { url: Url }) {
  const [term, setTerm] = useState("");
  const selected = new Set(url.get("states").split(",").filter(Boolean));
  return (
    <fieldset className="space-y-2">
      <legend className="font-medium">State</legend>
      <Input
        aria-label="Search states"
        placeholder="Search states"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
      />
      <button
        type="button"
        className="min-h-8 font-medium text-primary hover:underline"
        onClick={() => url.set({ states: null })}
      >
        All states
      </button>
      <div className="max-h-44 overflow-y-auto rounded-input border border-border">
        {Object.entries({ ...states, unknown: "Unknown state" })
          .sort((a, b) => a[1].localeCompare(b[1]))
          .filter(([, name]) => name.toLowerCase().includes(term.toLowerCase()))
          .map(([code, name]) => (
            <CheckLabel
              key={code}
              className="rounded-none px-3 hover:bg-subtle has-checked:bg-primary-tint"
            >
              <input
                type="checkbox"
                checked={selected.has(code)}
                onChange={(e) => {
                  if (e.target.checked) selected.add(code);
                  else selected.delete(code);
                  url.set({ states: [...selected].join(",") || null });
                }}
              />
              {name}
            </CheckLabel>
          ))}
      </div>
    </fieldset>
  );
}
