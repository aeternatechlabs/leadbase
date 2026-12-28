"use client";

import {
  can,
  leadSourceLabels,
  leadSources,
  leadStages,
  services,
  type LeadStage,
} from "@leadbase/shared";
import {
  Avatar,
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EmptyState,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
  toast,
  type TablePin,
} from "@leadbase/ui";
import {
  columnVisibilityFeature,
  createColumnHelper,
  rowSelectionFeature,
  tableFeatures,
  useTable,
  type ColumnVisibilityState,
  type RowSelectionState,
} from "@tanstack/react-table";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileUp,
  KanbanSquare,
  MoreHorizontal,
  PhoneCall,
  Rows3,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { FilterMenu, SavedViews, StageBadge, ViewSwitch, downloadFromApi } from "@/components/crm";
import { ListError, ListSkeleton } from "@/components/list-states";
import { ColumnPicker, ListSortTrigger, ListToolbar, countSet } from "@/components/list-tools";
import { toastError } from "@/lib/admin-api";
import { callApi } from "@/lib/ai-calls-api";
import { API_URL } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { crmApi, useAgents, useLeadCounts, useLeads, useTags, type LeadRow } from "@/lib/crm-api";
import { useBusinessLines } from "@/lib/sourcing-api";
import { formatDate, formatPhone, servicesLabel, sourceLabel, stageLabel } from "@/lib/format";
import { useListKeys } from "@/lib/list-keys";
import { useMediaQuery } from "@/lib/use-media";
import { useUrlState } from "@/lib/url-state";
import { NewLeadDialog } from "./new-lead-dialog";

const features = tableFeatures({ columnVisibilityFeature, rowSelectionFeature });
const helper = createColumnHelper<typeof features, LeadRow>();
const emptyRows: LeadRow[] = [];

/** Columns users can hide (§12). Name and selection always show. */
const optionalColumns = [
  { id: "stage", label: "Stage" },
  { id: "owner", label: "Owner" },
  { id: "phone", label: "Phone" },
  { id: "company", label: "Company" },
  { id: "services", label: "Services" },
  { id: "source", label: "Source" },
  { id: "next", label: "Next action" },
  { id: "created", label: "Created" },
] as const;

function leadCountLabel(n: number): string {
  return `${n} ${n === 1 ? "lead" : "leads"}`;
}

/** Every stage of every line, in order, for the stage filter and bulk move (§10). */
function useAllStages() {
  const lines = useBusinessLines().data?.lines ?? [];
  const keys: string[] = [];
  for (const l of lines) for (const s of l.stages) if (!keys.includes(s.key)) keys.push(s.key);
  return keys.length ? keys : [...leadStages];
}
const sourceOptions = leadSources.map((s) => ({ value: s, label: leadSourceLabels[s] }));
const serviceOptions = services.map((s) => ({ value: s.slug, label: s.name }));

/** The checkbox and name stay pinned while the table scrolls sideways. */
function leadPin(id: string): TablePin | undefined {
  return id === "select" ? "select" : id === "name" ? "afterSelect" : undefined;
}

function SortHeader({
  label,
  field,
  sort,
  onSort,
}: {
  label: string;
  field: string;
  sort: string;
  onSort: (s: string) => void;
}) {
  const active = sort.replace("-", "") === field;
  const desc = sort.startsWith("-");
  return (
    <button
      type="button"
      onClick={() =>
        onSort(active && !desc ? (field === "stage" ? "-createdAt" : `-${field}`) : field)
      }
      className="inline-flex min-h-9 items-center gap-1 font-semibold hover:text-text max-lg:min-h-11"
      aria-label={active && field === "stage" ? "Clear Stage sort" : `Sort by ${label}`}
    >
      {label}
      {active ? (
        desc ? (
          <ArrowDown aria-hidden className="size-3.5" />
        ) : (
          <ArrowUp aria-hidden className="size-3.5" />
        )
      ) : null}
    </button>
  );
}

function LeadsTable({
  rows,
  sort,
  onSort,
  selection,
  onSelection,
  visibility,
  onVisibility,
}: {
  rows: LeadRow[];
  sort: string;
  onSort: (s: string) => void;
  selection: RowSelectionState;
  onSelection: (s: RowSelectionState) => void;
  visibility: ColumnVisibilityState;
  onVisibility: (v: ColumnVisibilityState) => void;
}) {
  const columns = useMemo(
    () =>
      helper.columns([
        helper.display({
          id: "select",
          header: ({ table }) => (
            <Checkbox
              aria-label="Select all leads on this page"
              checked={
                table.getIsAllPageRowsSelected()
                  ? true
                  : table.getIsSomePageRowsSelected()
                    ? "indeterminate"
                    : false
              }
              onCheckedChange={(v) => table.toggleAllPageRowsSelected(v === true)}
            />
          ),
          cell: ({ row }) => (
            <Checkbox
              aria-label={`Select ${row.original.contact.name}`}
              checked={row.getIsSelected()}
              onCheckedChange={(v) => row.toggleSelected(v === true)}
            />
          ),
        }),
        helper.display({
          id: "name",
          header: () => <SortHeader label="Name" field="name" sort={sort} onSort={onSort} />,
          cell: ({ row }) => (
            <span className="flex items-center gap-2.5">
              <Avatar name={row.original.contact.name} size="sm" />
              <Link
                href={`/leads/detail/?id=${row.original.id}`}
                data-row-link
                title={row.original.contact.name}
                className="inline-block max-w-48 truncate align-middle font-medium text-text hover:text-primary hover:underline sm:max-w-40 lg:max-w-56"
              >
                {row.original.contact.name}
              </Link>
            </span>
          ),
        }),
        helper.display({
          id: "stage",
          header: () => <SortHeader label="Stage" field="stage" sort={sort} onSort={onSort} />,
          cell: ({ row }) => <StageBadge stage={row.original.stage} />,
        }),
        helper.display({
          id: "next",
          header: () => (
            <SortHeader label="Next action" field="nextActionAt" sort={sort} onSort={onSort} />
          ),
          cell: ({ row }) => formatDate(row.original.nextActionAt),
        }),
        helper.display({
          id: "owner",
          header: "Owner",
          cell: ({ row }) =>
            row.original.owner?.name ?? <span className="text-text-muted">Unassigned</span>,
        }),
        helper.display({
          id: "phone",
          header: "Phone",
          cell: ({ row }) => (
            <span className="font-mono text-13">{formatPhone(row.original.contact.phone)}</span>
          ),
        }),
        helper.display({
          id: "company",
          header: "Company",
          cell: ({ row }) => row.original.contact.company?.name ?? "—",
        }),
        helper.display({
          id: "services",
          header: "Services",
          cell: ({ row }) => (
            <span className="line-clamp-1 max-w-56">
              {servicesLabel(row.original.serviceInterest)}
            </span>
          ),
        }),
        helper.display({
          id: "source",
          header: "Source",
          cell: ({ row }) => sourceLabel(row.original.source),
        }),
        helper.display({
          id: "created",
          header: () => (
            <SortHeader label="Created" field="createdAt" sort={sort} onSort={onSort} />
          ),
          cell: ({ row }) => formatDate(row.original.createdAt),
        }),
      ]),
    [sort, onSort],
  );

  const table = useTable({
    features,
    columns,
    data: rows,
    getRowId: (row) => row.id,
    state: { rowSelection: selection, columnVisibility: visibility },
    onRowSelectionChange: (u) => onSelection(typeof u === "function" ? u(selection) : u),
    onColumnVisibilityChange: (u) => onVisibility(typeof u === "function" ? u(visibility) : u),
  });

  return (
    <Table framed={false}>
      <TableCaption>Leads</TableCaption>
      <TableHeader>
        {table.getHeaderGroups().map((group) => (
          <TableRow key={group.id} className="hover:bg-transparent">
            {group.headers.map((header) => (
              <TableHead
                key={header.id}
                pin={leadPin(header.column.id)}
                aria-sort={
                  (header.column.id === "next"
                    ? "nextActionAt"
                    : header.column.id === "created"
                      ? "createdAt"
                      : header.column.id) === sort.replace(/^-/, "")
                    ? sort.startsWith("-")
                      ? "descending"
                      : "ascending"
                    : undefined
                }
              >
                {header.isPlaceholder ? null : <table.FlexRender header={header} />}
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody>
        {table.getRowModel().rows.map((row) => (
          <TableRow key={row.id} data-state={row.getIsSelected() ? "selected" : undefined}>
            {row.getVisibleCells().map((cell) => (
              <TableCell key={cell.id} pin={leadPin(cell.column.id)}>
                <table.FlexRender cell={cell} />
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** Phone layout of the lead table: identity and status, next step and owner, then all extra fields. */
function LeadsMobileList({
  rows,
  selection,
  onSelection,
}: {
  rows: LeadRow[];
  selection: RowSelectionState;
  onSelection: (s: RowSelectionState) => void;
}) {
  return (
    <ul aria-label="Leads" className="divide-y divide-border">
      {rows.map((lead) => {
        const selected = !!selection[lead.id];
        return (
          <li
            key={lead.id}
            data-state={selected ? "selected" : undefined}
            className={cn("px-4 py-3", selected && "bg-primary-tint")}
          >
            <div className="flex items-start gap-3">
              <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
                <Checkbox
                  aria-label={`Select ${lead.contact.name}`}
                  checked={selected}
                  onCheckedChange={(v) => {
                    const next = { ...selection };
                    if (v === true) next[lead.id] = true;
                    else delete next[lead.id];
                    onSelection(next);
                  }}
                />
              </label>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <Link
                    href={`/leads/detail/?id=${lead.id}`}
                    data-row-link
                    className="min-w-0 break-words text-base font-semibold text-text hover:text-primary hover:underline"
                  >
                    {lead.contact.name}
                  </Link>
                  <StageBadge stage={lead.stage} />
                </div>
                <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-13 text-text-muted">
                  <span className="font-medium text-text">
                    {lead.nextActionAt
                      ? `Next: ${formatDate(lead.nextActionAt)}`
                      : "No next action"}
                  </span>
                  <span className="min-w-0 break-words">{lead.owner?.name ?? "Unassigned"}</span>
                  {lead.contact.phone ? (
                    <span className="font-mono">{formatPhone(lead.contact.phone)}</span>
                  ) : null}
                </p>
              </div>
            </div>
            <details className="group pl-14">
              <summary className="inline-flex min-h-11 cursor-pointer items-center text-13 font-medium text-primary">
                Details{" "}
                <ChevronDown
                  aria-hidden
                  className="ml-1 size-4 group-open:rotate-180 motion-safe:transition-transform"
                />
              </summary>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 pt-1 text-13">
                <dt className="text-text-muted">Company</dt>
                <dd className="break-words text-text">{lead.contact.company?.name ?? "—"}</dd>
                <dt className="text-text-muted">Services</dt>
                <dd className="break-words text-text">{servicesLabel(lead.serviceInterest)}</dd>
                <dt className="text-text-muted">Source</dt>
                <dd className="text-text">{sourceLabel(lead.source)}</dd>
                <dt className="text-text-muted">Created</dt>
                <dd className="text-text">{formatDate(lead.createdAt)}</dd>
              </dl>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

function LeadCard({
  lead,
  stages,
  onMove,
}: {
  lead: LeadRow;
  stages: string[];
  onMove: (stage: LeadStage) => void;
}) {
  return (
    <li className="rounded-input border border-border bg-surface p-3">
      <Link
        href={`/leads/detail/?id=${lead.id}`}
        data-row-link
        className="block font-medium text-text hover:text-primary hover:underline"
      >
        {lead.contact.name}
      </Link>
      <p className="mt-0.5 line-clamp-1 text-13 text-text-muted">
        {servicesLabel(lead.serviceInterest)}
      </p>
      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="truncate text-xs text-text-muted">{lead.owner?.name ?? "Unassigned"}</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Move ${lead.contact.name} to another stage`}
            >
              Move
              <ChevronDown aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Move to</DropdownMenuLabel>
            {stages
              .filter((s) => s !== lead.stage)
              .map((s) => (
                <DropdownMenuItem key={s} onSelect={() => onMove(s as LeadStage)}>
                  {stageLabel(s)}
                </DropdownMenuItem>
              ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

/** Board view (§10): one column per pipeline stage. Moving a card changes the stage. */
function LeadsBoard({ query }: { query: string }) {
  // The board shows one business line at a time, with that line's stages (§10).
  const lines = useBusinessLines().data?.lines ?? [];
  const lineId = new URLSearchParams(query).get("line") || lines[0]?.id || "";
  const line = lines.find((l) => l.id === lineId);
  const lineStages = line?.stages.map((s) => s.key) ?? [...leadStages];
  const boardStages = lineStages.filter((s) => s !== "nurture" && s !== "do_not_contact");
  const boardQuery = useMemo(() => {
    const p = new URLSearchParams(query);
    p.delete("stage");
    p.delete("page");
    if (lineId) p.set("line", lineId);
    p.set("pageSize", "200");
    return p.toString();
  }, [query, lineId]);
  const leads = useLeads(boardQuery);
  const qc = useQueryClient();
  const router = useRouter();

  async function move(lead: LeadRow, stage: LeadStage) {
    // Lost needs a reason (§10), so it opens the lead with the reason prompt.
    if (stage === "lost") {
      router.push(`/leads/detail/?id=${lead.id}&lost=1`);
      return;
    }
    try {
      await crmApi.updateLead({ id: lead.id, stage });
      await qc.invalidateQueries({ queryKey: ["leads"] });
      toast.success(`${lead.contact.name} moved to ${stageLabel(stage)}`);
    } catch (err) {
      toastError(err);
    }
  }

  // The board pans sideways natively. These controls also move between stages by keyboard, so a
  // stage that sits off-screen is reachable without dragging or horizontal scrolling.
  const colRefs = useRef<Record<string, HTMLElement | null>>({});
  const [shown, setShown] = useState("");
  const current = boardStages.includes(shown) ? shown : (boardStages[0] ?? "");
  const currentIndex = boardStages.indexOf(current);
  function showStage(stage: string) {
    if (!stage) return;
    setShown(stage);
    const reduce =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    colRefs.current[stage]?.scrollIntoView({
      behavior: reduce ? "auto" : "smooth",
      inline: "start",
      block: "nearest",
    });
  }

  if (leads.isPending) return <ListSkeleton label="Loading the board" />;
  if (leads.isError) return <ListError error={leads.error} onRetry={() => void leads.refetch()} />;
  const byStage = (s: string) => leads.data.leads.filter((l) => l.stage === s);

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          size="sm"
          disabled={currentIndex <= 0}
          onClick={() => showStage(boardStages[currentIndex - 1] ?? "")}
        >
          <ChevronLeft aria-hidden />
          Previous stage
        </Button>
        <Select value={current} onValueChange={showStage}>
          <SelectTrigger aria-label="Stage to show" className="h-9 w-auto min-w-36 text-13">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {boardStages.map((s) => (
              <SelectItem key={s} value={s}>
                {stageLabel(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="secondary"
          size="sm"
          disabled={currentIndex < 0 || currentIndex >= boardStages.length - 1}
          onClick={() => showStage(boardStages[currentIndex + 1] ?? "")}
        >
          Next stage
          <ChevronRight aria-hidden />
        </Button>
        <span className="text-13 text-text-muted">
          {currentIndex + 1} of {boardStages.length} stages
        </span>
      </div>
      <div
        role="region"
        aria-label="Lead board"
        tabIndex={0}
        className="flex gap-3 overflow-x-auto overscroll-x-contain rounded-card pb-2"
      >
        {boardStages.map((stage) => {
          const items = byStage(stage);
          return (
            <section
              key={stage}
              ref={(el) => {
                colRefs.current[stage] = el;
              }}
              aria-labelledby={`col-${stage}`}
              className="flex w-64 shrink-0 flex-col gap-2 rounded-card bg-subtle p-2"
            >
              <h2
                id={`col-${stage}`}
                className="flex items-center justify-between px-1 text-13 font-semibold text-text"
              >
                {stageLabel(stage)}
                <span className="font-normal tabular-nums text-text-muted">{items.length}</span>
              </h2>
              {items.length ? (
                <ul className="flex flex-col gap-2">
                  {items.map((l) => (
                    <LeadCard
                      key={l.id}
                      lead={l}
                      stages={lineStages}
                      onMove={(s) => void move(l, s)}
                    />
                  ))}
                </ul>
              ) : (
                <p className="px-1 py-4 text-center text-13 text-text-muted">No leads</p>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}

function BulkBar({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const allStages = useAllStages();
  const me = useMe().data;
  const agents = useAgents();
  const tags = useTags();
  const qc = useQueryClient();
  const canAssign = me ? can(me.permissions, "leads.assign") : false;
  const canAiCall = me ? can(me.permissions, "ai_calls.manage") : false;
  const router = useRouter();
  const [calling, setCalling] = useState(false);

  /** Checks the selected leads as an AI call list and opens its report (§11.3 step 1). */
  async function aiCall() {
    setCalling(true);
    try {
      const name = `Leads ${new Date().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}`;
      const res = await callApi.prepareFromLeads(name, ids);
      onDone();
      router.push(`/ai-calls/?id=${res.campaign.id}`);
    } catch (err) {
      toastError(err);
    } finally {
      setCalling(false);
    }
  }

  async function run(body: Parameters<typeof crmApi.bulk>[0], label: string) {
    try {
      const res = await crmApi.bulk(body);
      await qc.invalidateQueries({ queryKey: ["leads"] });
      toast.success(
        res.skipped
          ? `${label} ${res.updated} leads. ${res.skipped} were outside your access and not changed.`
          : `${label} ${res.updated} leads.`,
      );
      onDone();
    } catch (err) {
      toastError(err);
    }
  }

  return (
    <div
      role="region"
      aria-label="Bulk actions"
      className="mb-3 flex flex-wrap items-center gap-2 rounded-card border border-border bg-surface px-3 py-2 shadow-popover"
    >
      <span className="border-r border-border pr-3 text-13 font-semibold text-text">
        {ids.length} selected
      </span>
      {canAssign ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" size="sm">
              Assign
              <ChevronDown aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="max-h-72 overflow-y-auto">
            <DropdownMenuItem
              onSelect={() => void run({ action: "assign", ids, ownerId: null }, "Unassigned")}
            >
              Unassigned
            </DropdownMenuItem>
            {agents.data?.agents.map((a) => (
              <DropdownMenuItem
                key={a.id}
                onSelect={() =>
                  void run({ action: "assign", ids, ownerId: a.id }, `Assigned to ${a.name}:`)
                }
              >
                {a.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="secondary" size="sm">
            Change stage
            <ChevronDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {allStages
            .filter((s) => s !== "lost")
            .map((s) => (
              <DropdownMenuItem
                key={s}
                onSelect={() =>
                  void run(
                    { action: "stage", ids, stage: s as LeadStage },
                    `Moved to ${stageLabel(s)}:`,
                  )
                }
              >
                {stageLabel(s)}
              </DropdownMenuItem>
            ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="secondary" size="sm">
            Add tag
            <ChevronDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          {tags.data?.tags.map((t) => (
            <DropdownMenuItem
              key={t.id}
              onSelect={() => void run({ action: "tag", ids, tagId: t.id }, `Tagged ${t.name}:`)}
            >
              {t.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {canAiCall ? (
        <Button variant="secondary" size="sm" onClick={() => void aiCall()} disabled={calling}>
          <PhoneCall aria-hidden />
          AI call
        </Button>
      ) : null}
      <Button variant="ghost" size="sm" onClick={onDone} className="ml-auto">
        Clear selection
      </Button>
    </div>
  );
}

const VISIBILITY_KEY = "leadbase.leads.columns";

function readVisibility(): ColumnVisibilityState {
  if (typeof window === "undefined") return {};
  try {
    const saved = window.localStorage.getItem(VISIBILITY_KEY);
    return saved ? (JSON.parse(saved) as ColumnVisibilityState) : {};
  } catch {
    // A broken preference just shows every column.
    return {};
  }
}

export function LeadsView() {
  const url = useUrlState();
  const me = useMe().data;
  const agents = useAgents();
  const tags = useTags();
  const view = url.get("view") === "board" ? "board" : "table";
  const sort = url.get("sort") || "-createdAt";
  const page = Number(url.get("page") || "1");
  const pageSize = 25;
  const listQuery = useMemo(() => {
    const p = new URLSearchParams(url.query);
    p.delete("view");
    p.delete("new");
    return p.toString();
  }, [url.query]);
  const leads = useLeads(view === "table" ? listQuery : "");
  const allStages = useAllStages();
  const lineList = useBusinessLines().data?.lines ?? [];
  const counts = useLeadCounts(listQuery);
  const [selection, setSelection] = useState<RowSelectionState>({});
  // The column picker is a personal preference, kept in this browser.
  const [visibility, setVisibility] = useState<ColumnVisibilityState>(readVisibility);
  const q = url.get("q");
  const [search, setSearch] = useState(q);
  const wideList = useMediaQuery("(min-width: 640px)");
  useListKeys();

  // When the URL changes (a saved view, a shared link, the top-bar search), the search box follows
  // it and the selection is cleared, so a bulk action never applies to rows no longer shown.
  const [seen, setSeen] = useState({ q, listQuery });
  if (seen.q !== q || seen.listQuery !== listQuery) {
    setSeen({ q, listQuery });
    if (seen.q !== q) setSearch(q);
    if (seen.listQuery !== listQuery) setSelection({});
  }

  function toggleColumn(id: string, on: boolean) {
    const next = { ...visibility, [id]: on };
    setVisibility(next);
    localStorage.setItem(VISIBILITY_KEY, JSON.stringify(next));
  }

  function onSearch(e: FormEvent) {
    e.preventDefault();
    url.set({ q: search.trim() || null });
  }

  async function onExport() {
    try {
      await downloadFromApi(
        `${API_URL}/api/leads/export${listQuery ? `?${listQuery}` : ""}`,
        "leads.csv",
      );
      toast.success("Export downloaded. It is recorded in the audit log.");
    } catch (err) {
      toastError(err);
    }
  }

  const canExport = me ? can(me.permissions, "data.export") : false;
  const canWrite = me ? can(me.permissions, "leads.write") : false;
  const ids = Object.keys(selection).filter((k) => selection[k]);
  const total = leads.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const filtered = listQuery.replace(/(^|&)(sort|page)=[^&]*/g, "").length > 0;
  const ownerOptions = [
    { value: "me", label: "Me" },
    { value: "none", label: "Unassigned" },
    ...(agents.data?.agents.map((a) => ({ value: a.id, label: a.name })) ?? []),
  ];

  return (
    <>
      <PageHeader
        title="Leads"
        description={
          counts.data
            ? leadCountLabel(Object.values(counts.data.counts).reduce((a, b) => a + (b ?? 0), 0))
            : "Loading leads…"
        }
        actions={
          <>
            {canWrite ? <NewLeadDialog /> : null}
            {canExport || (canWrite && !me?.user.isGuest) ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="secondary" aria-label="More" className="max-sm:w-11 max-sm:px-0">
                    <MoreHorizontal aria-hidden />
                    <span className="max-sm:sr-only">More</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-52">
                  {canExport ? (
                    <DropdownMenuItem onSelect={() => void onExport()}>
                      <Download aria-hidden />
                      Export CSV
                    </DropdownMenuItem>
                  ) : null}
                  {canWrite ? (
                    <>
                      {canExport ? <DropdownMenuSeparator /> : null}
                      <DropdownMenuItem asChild>
                        <Link href="/import/">
                          <FileUp aria-hidden />
                          Import CSV
                        </Link>
                      </DropdownMenuItem>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </>
        }
      />

      <ListToolbar
        sort={
          !wideList && view === "table" ? (
            <Select value={sort} onValueChange={(value) => url.set({ sort: value })}>
              <ListSortTrigger label="Sort leads" active={sort !== "-createdAt"} />
              <SelectContent>
                <SelectItem value="-createdAt">Newest first</SelectItem>
                <SelectItem value="createdAt">Oldest first</SelectItem>
                <SelectItem value="nextActionAt">Next action, earliest first</SelectItem>
                <SelectItem value="-nextActionAt">Next action, latest first</SelectItem>
                <SelectItem value="name">Name A–Z</SelectItem>
                <SelectItem value="-name">Name Z–A</SelectItem>
                <SelectItem value="stage">Stage</SelectItem>
              </SelectContent>
            </Select>
          ) : null
        }
        search={
          <form role="search" onSubmit={onSearch}>
            <label htmlFor="leads-search" className="sr-only">
              Search leads
            </label>
            <div className="relative">
              <Search
                aria-hidden
                className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted"
              />
              <Input
                id="leads-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name, phone, email…"
                className="h-9 w-full pl-9 lg:max-w-sm"
              />
            </div>
          </form>
        }
        filters={
          <>
            {view === "table" ? (
              <FilterMenu
                label="Stage"
                options={allStages.map((s) => ({ value: s, label: stageLabel(s) }))}
                selected={url.list("stage")}
                onChange={(v) => url.set({ stage: v })}
              />
            ) : null}
            <Select
              value={url.get("line") || "any"}
              onValueChange={(v) => url.set({ line: v === "any" ? null : v })}
            >
              <SelectTrigger className="h-9 w-auto min-w-32 max-w-64" aria-label="Business line">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">
                  {view === "board" ? (lineList[0]?.name ?? "Every line") : "Every line"}
                </SelectItem>
                {lineList.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={url.get("owner") || "any"}
              onValueChange={(v) => url.set({ owner: v === "any" ? null : v })}
            >
              <SelectTrigger className="h-9 w-auto min-w-32 max-w-64" aria-label="Owner">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Any owner</SelectItem>
                {ownerOptions.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FilterMenu
              label="Source"
              options={sourceOptions}
              selected={url.list("source")}
              onChange={(v) => url.set({ source: v })}
            />
          </>
        }
        more={
          <>
            <FilterMenu
              label="Service"
              options={serviceOptions}
              selected={url.list("service")}
              onChange={(v) => url.set({ service: v })}
            />
            {tags.data?.tags.length ? (
              <Select
                value={url.get("tag") || "any"}
                onValueChange={(v) => url.set({ tag: v === "any" ? null : v })}
              >
                <SelectTrigger className="h-9 w-auto min-w-32 max-w-64" aria-label="Tag">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">Any tag</SelectItem>
                  {tags.data.tags.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </>
        }
        moreCount={countSet(url, ["service", "tag"])}
        filterCount={countSet(url, ["stage", "line", "owner", "source", "service", "tag"])}
        clear={
          filtered ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => url.replaceAll(view === "board" ? "view=board" : "")}
            >
              Clear filters
            </Button>
          ) : null
        }
        end={
          <>
            <SavedViews
              module="leads"
              query={listQuery}
              onApply={(q) =>
                url.replaceAll(view === "board" ? (q ? `${q}&view=board` : "view=board") : q)
              }
            />
            {view === "table" && wideList ? (
              <ColumnPicker
                columns={optionalColumns}
                isVisible={(id) => visibility[id] !== false}
                onToggle={toggleColumn}
              />
            ) : null}
            <ViewSwitch
              label="Show leads as"
              value={view}
              options={[
                { value: "table", label: "Table", icon: Rows3 },
                { value: "board", label: "Board", icon: KanbanSquare },
              ]}
              onChange={(v) => url.set({ view: v === "board" ? "board" : null, page: null })}
            />
          </>
        }
      />

      {view === "board" ? (
        <LeadsBoard query={listQuery} />
      ) : leads.isPending ? (
        <ListSkeleton label="Loading leads" rows={6} />
      ) : leads.isError ? (
        <ListError error={leads.error} onRetry={() => void leads.refetch()} />
      ) : leads.data.leads.length === 0 ? (
        <EmptyState
          icon={KanbanSquare}
          title={filtered ? "No leads match these filters" : "No leads yet"}
          description={
            filtered
              ? "Try removing a filter, or search for a different name or number."
              : "Website enquiries arrive here automatically. You can also add a lead or import a CSV."
          }
          action={
            filtered ? (
              <Button variant="secondary" onClick={() => url.replaceAll("")}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {ids.length && !me?.user.isGuest ? (
            <BulkBar ids={ids} onDone={() => setSelection({})} />
          ) : null}
          <div className="overflow-hidden rounded-card border border-border bg-surface shadow-xs">
            {wideList ? (
              <LeadsTable
                rows={leads.data.leads ?? emptyRows}
                sort={sort}
                onSort={(s) => url.set({ sort: s })}
                selection={selection}
                onSelection={setSelection}
                visibility={visibility}
                onVisibility={setVisibility}
              />
            ) : (
              <LeadsMobileList
                rows={leads.data.leads ?? emptyRows}
                selection={selection}
                onSelection={setSelection}
              />
            )}
            <nav
              aria-label="Pages"
              className="flex items-center justify-between border-t border-border px-5 py-2 text-13 text-text-muted"
            >
              <span className="tabular-nums">
                {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, total)} of {total}
              </span>
              <div className={cn("flex gap-1", pages === 1 && "invisible")}>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => url.set({ page: String(page - 1) }, { keepPage: true })}
                >
                  <ChevronLeft aria-hidden />
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page >= pages}
                  onClick={() => url.set({ page: String(page + 1) }, { keepPage: true })}
                >
                  Next
                  <ChevronRight aria-hidden />
                </Button>
              </div>
            </nav>
          </div>
        </>
      )}
    </>
  );
}
