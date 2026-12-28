"use client";

import { can, taskTypeLabels, taskTypes, type TaskType } from "@leadbase/shared";
import {
  Badge,
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Field,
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
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import {
  CalendarCheck,
  Check,
  ChevronDown,
  Download,
  MoreHorizontal,
  RotateCcw,
  Search,
} from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { FilterMenu, SavedViews, ViewSwitch, downloadFromApi } from "@/components/crm";
import { ListError, ListSkeleton } from "@/components/list-states";
import {
  ColumnPicker,
  ListSortTrigger,
  ListToolbar,
  Pager,
  countSet,
  useHiddenColumns,
  useSelection,
} from "@/components/list-tools";
import { toastError } from "@/lib/admin-api";
import { API_URL } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { crmApi, crmKeys, useAgents, useTasks, type Task } from "@/lib/crm-api";
import { dueLabel, formatDate, formatDateTime } from "@/lib/format";
import { useListKeys } from "@/lib/list-keys";
import { useMediaQuery } from "@/lib/use-media";
import { useUrlState } from "@/lib/url-state";

const PAGE_SIZE = 50;

/**
 * The five fixed views, kept as built-in saved views (§12). Each is just a URL query, the same as
 * a view a person saves.
 */
const builtInViews = [
  { key: "open", name: "All open", query: "" },
  { key: "overdue", name: "Overdue", query: "due=overdue" },
  { key: "today", name: "Today", query: "due=today" },
  { key: "upcoming", name: "Upcoming", query: "due=upcoming" },
  { key: "done", name: "Done", query: "status=done" },
] as const;

/** Columns users can hide (§12). Selection and title always show. */
const columns = [
  { id: "type", label: "Type" },
  { id: "due", label: "Due" },
  { id: "contact", label: "Contact" },
  { id: "assignee", label: "Assignee" },
  { id: "status", label: "Status" },
  { id: "created", label: "Created" },
] as const;

const typeOptions = taskTypes.map((t) => ({ value: t, label: taskTypeLabels[t] }));

/** The list query without paging, so a built-in view still matches on page 2. */
function viewQuery(query: string) {
  const p = new URLSearchParams(query);
  p.delete("page");
  return p.toString();
}

function DoneToggle({ task }: { task: Task }) {
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  const done = task.status === "done";
  // A prospect's call back or meeting is finished by saving the call's outcome on the prospect,
  // so the prospect moves on with it (owner decision, 4 Dec 2026). "Send info" is ticked here.
  if (!done && task.prospect && task.type !== "send_info")
    return (
      <Button asChild variant="ghost" size="sm">
        <Link href={`/sourcing/prospects/detail/?id=${task.prospect.id}`}>Open prospect</Link>
      </Button>
    );

  async function toggle() {
    setPending(true);
    try {
      await crmApi.updateTask({ id: task.id, status: done ? "open" : "done" });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["tasks"] }),
        qc.invalidateQueries({ queryKey: crmKeys.home }),
      ]);
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => void toggle()}
      disabled={pending}
      aria-label={done ? `Reopen ${task.title}` : `Mark ${task.title} done`}
    >
      {done ? <RotateCcw aria-hidden /> : <Check aria-hidden />}
      {done ? "Reopen" : "Done"}
    </Button>
  );
}

/** Phone layout: task title, due badge, record link, assignee and the complete action, no sideways scroll. */
function TasksMobileList({
  rows,
  selection,
  visible,
}: {
  rows: Task[];
  selection: { has: (id: string) => boolean; toggle: (id: string, on: boolean) => void };
  visible: (id: string) => boolean;
}) {
  return (
    <ul aria-label="Tasks" className="divide-y divide-border">
      {rows.map((t) => {
        const due = dueLabel(t.dueAt);
        const done = t.status === "done";
        const selected = selection.has(t.id);
        return (
          <li
            key={t.id}
            data-state={selected ? "selected" : undefined}
            className={cn("px-4 py-3", selected && "bg-primary-tint")}
          >
            <div className="flex items-start gap-3">
              <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
                <Checkbox
                  aria-label={`Select ${t.title}`}
                  checked={selected}
                  onCheckedChange={(v) => selection.toggle(t.id, v === true)}
                />
              </label>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <p
                    className={cn(
                      "break-words text-sm font-semibold",
                      done ? "text-text-muted line-through" : "text-text",
                    )}
                  >
                    {t.title}
                    {t.source === "cold_email" && t.sourceRef && (
                      <Link
                        className="ml-2 underline"
                        href={"/cold-email/?reply=" + encodeURIComponent(t.sourceRef)}
                      >
                        Read reply
                      </Link>
                    )}{" "}
                    {t.source === "website_enquiry" ? (
                      <span className="ml-2 inline-flex align-middle">
                        <Badge tone="warning">Enquiry</Badge>
                      </span>
                    ) : null}
                  </p>
                  <Badge tone={done ? "success" : due.overdue ? "danger" : "neutral"}>
                    {done ? "Done" : due.overdue ? "Overdue" : "Open"}
                  </Badge>
                </div>
                <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-13 text-text-muted">
                  <span className={cn(!done && due.overdue && "font-medium text-danger")}>
                    {done ? formatDateTime(t.dueAt) : due.text}
                  </span>
                  {visible("assignee") ? <span>{t.assignee.name}</span> : null}
                </p>
                {visible("contact") && t.source === "website_enquiry" && t.lead ? (
                  <Link
                    href={`/leads/detail/?id=${t.lead.id}`}
                    className="mt-1 inline-block text-13 font-medium text-primary hover:underline"
                  >
                    Open enquiry
                  </Link>
                ) : visible("contact") && t.contact ? (
                  <Link
                    href={`/contacts/detail/?id=${t.contact.id}`}
                    className="mt-1 inline-block text-13 font-medium text-primary hover:underline"
                  >
                    {t.contact.name}
                  </Link>
                ) : visible("contact") && t.prospect ? (
                  <Link
                    href={`/sourcing/prospects/detail/?id=${t.prospect.id}`}
                    className="mt-1 inline-block text-13 font-medium text-primary hover:underline"
                  >
                    {t.prospect.name}
                  </Link>
                ) : null}
              </div>
            </div>
            <div className="mt-1 flex flex-wrap items-center justify-between gap-2 pl-11">
              <DoneToggle task={t} />
              <details>
                <summary className="inline-flex min-h-11 cursor-pointer items-center text-13 font-medium text-primary">
                  Details
                </summary>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 pb-1 text-13">
                  {visible("type") ? (
                    <>
                      <dt className="text-text-muted">Type</dt>
                      <dd className="text-text">{taskTypeLabels[t.type as TaskType]}</dd>
                    </>
                  ) : null}
                  {visible("created") ? (
                    <>
                      <dt className="text-text-muted">Created</dt>
                      <dd className="text-text">{formatDate(t.createdAt)}</dd>
                    </>
                  ) : null}
                </dl>
              </details>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Bulk complete and reassign (§12). The API checks each task and reports what it skipped. */
function TaskBulkBar({ ids, onDone }: { ids: string[]; onDone: () => void }) {
  const me = useMe().data;
  const agents = useAgents();
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  const canReassign = me ? can(me.permissions, "contacts.assign") : false;

  async function run(
    body:
      | { action: "complete"; ids: string[] }
      | { action: "reassign"; ids: string[]; assigneeId: string },
    label: string,
  ) {
    setPending(true);
    try {
      const res = await crmApi.bulkTasks(body);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["tasks"] }),
        qc.invalidateQueries({ queryKey: crmKeys.home }),
      ]);
      toast.success(
        res.skipped
          ? `${label} ${res.updated} tasks. ${res.skipped} were outside your access and not changed.`
          : `${label} ${res.updated} tasks.`,
      );
      onDone();
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <div
      role="region"
      aria-label="Bulk actions"
      className="mb-3 flex flex-wrap items-center gap-2 rounded-card border border-border bg-surface px-3 py-2 shadow-xs"
    >
      <span className="border-r border-border pr-3 text-13 font-semibold text-text">
        {ids.length} {ids.length === 1 ? "task" : "tasks"} selected
      </span>
      <Button
        variant="secondary"
        size="sm"
        disabled={pending}
        onClick={() => void run({ action: "complete", ids }, "Completed")}
      >
        <Check aria-hidden />
        Mark done
      </Button>
      {canReassign ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" size="sm" disabled={pending}>
              Reassign
              <ChevronDown aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="max-h-72 overflow-y-auto">
            {agents.data?.agents.map((a) => (
              <DropdownMenuItem
                key={a.id}
                onSelect={() =>
                  void run(
                    { action: "reassign", ids, assigneeId: a.id },
                    `Reassigned to ${a.name}:`,
                  )
                }
              >
                {a.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <Button variant="ghost" size="sm" onClick={onDone} className="ml-auto">
        Clear selection
      </Button>
    </div>
  );
}

/** Follow-ups and callbacks (§10) with the full list features (§12). State lives in the URL. */
export function TasksView() {
  const url = useUrlState();
  const me = useMe().data;
  const agents = useAgents();
  const tasks = useTasks(url.query);
  const cols = useHiddenColumns("leadbase.tasks.columns");
  const selection = useSelection(url.query);
  const q = url.get("q");
  const [search, setSearch] = useState(q);
  const [seenQ, setSeenQ] = useState(q);
  if (seenQ !== q) {
    setSeenQ(q);
    setSearch(q);
  }
  useListKeys();

  const current = viewQuery(url.query);
  const view = builtInViews.find((v) => v.query === current)?.key ?? "custom";
  const page = Number(url.get("page") || "1");
  const status = url.get("status") || "open";
  const assignee = url.get("assignee") || "me";
  // Seeing colleagues' tasks needs more than "own" contact scope (§8.2).
  const isManager = me && !me.user.isGuest ? can(me.permissions, "contacts.read", "team") : false;
  const canExport = me ? can(me.permissions, "data.export") : false;
  const rows = tasks.data?.tasks ?? [];
  const wideList = useMediaQuery("(min-width: 640px)");
  const total = tasks.data?.total ?? 0;
  const allIds = rows.map((t) => t.id);
  const allSelected = allIds.length > 0 && allIds.every((id) => selection.has(id));

  function onSearch(e: FormEvent) {
    e.preventDefault();
    url.set({ q: search.trim() || null });
  }

  async function onExport() {
    try {
      await downloadFromApi(
        `${API_URL}/api/tasks/export${url.query ? `?${url.query}` : ""}`,
        "tasks.csv",
      );
      toast.success("Export downloaded. It is recorded in the audit log.");
    } catch (err) {
      toastError(err);
    }
  }

  return (
    <>
      <PageHeader
        title="Tasks"
        description="Follow-ups in IST"
        actions={
          canExport ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary">
                  <MoreHorizontal aria-hidden />
                  More
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem onSelect={() => void onExport()}>
                  <Download aria-hidden />
                  Export CSV
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined
        }
      />
      {wideList ? (
        <ViewSwitch<string>
          label="Show tasks"
          value={view}
          options={builtInViews.map((v) => ({ value: v.key, label: v.name }))}
          onChange={(key) => url.replaceAll(builtInViews.find((v) => v.key === key)?.query ?? "")}
          className="mb-4"
        />
      ) : (
        <Select
          value={view}
          onValueChange={(key) =>
            url.replaceAll(builtInViews.find((v) => v.key === key)?.query ?? "")
          }
        >
          <SelectTrigger aria-label="Show tasks" className="mb-2">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {view === "custom" ? (
              <SelectItem value="custom" disabled>
                Filtered tasks
              </SelectItem>
            ) : null}
            {builtInViews.map((v) => (
              <SelectItem key={v.key} value={v.key}>
                {v.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      <ListToolbar
        search={
          <form role="search" onSubmit={onSearch}>
            <label htmlFor="tasks-search" className="sr-only">
              Search tasks
            </label>
            <div className="relative">
              <Search
                aria-hidden
                className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted"
              />
              <Input
                id="tasks-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Task or contact…"
                className="h-9 w-full pl-9 lg:max-w-sm"
              />
            </div>
          </form>
        }
        filters={
          <>
            <FilterMenu
              label="Type"
              options={typeOptions}
              selected={url.list("type")}
              onChange={(v) => url.set({ type: v })}
            />
          </>
        }
        more={
          <>
            <Field id="tasks-due-from" label="Due from">
              <Input
                id="tasks-due-from"
                type="date"
                value={url.get("dueFrom")}
                onChange={(e) => url.set({ dueFrom: e.target.value || null })}
                className="h-9 w-40"
              />
            </Field>
            <Field id="tasks-due-to" label="Due to">
              <Input
                id="tasks-due-to"
                type="date"
                value={url.get("dueTo")}
                onChange={(e) => url.set({ dueTo: e.target.value || null })}
                className="h-9 w-40"
              />
            </Field>
            {isManager ? (
              <Select
                value={assignee}
                onValueChange={(v) => url.set({ assignee: v === "me" ? null : v })}
              >
                <SelectTrigger className="h-9 w-auto min-w-32 max-w-64" aria-label="Assignee">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="me">Assigned to me</SelectItem>
                  <SelectItem value="any">Anyone</SelectItem>
                  {agents.data?.agents
                    .filter((a) => a.id !== me?.user.id)
                    .map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            ) : null}
          </>
        }
        moreCount={countSet(url, ["dueFrom", "dueTo", "assignee"])}
        filterCount={countSet(url, ["type", "dueFrom", "dueTo", "assignee"])}
        clear={
          view === "custom" ? (
            <Button variant="ghost" size="sm" onClick={() => url.replaceAll("")}>
              Clear filters
            </Button>
          ) : null
        }
        sort={
          <Select
            value={url.get("sort") || (status === "done" ? "-completedAt" : "dueAt")}
            onValueChange={(v) => url.set({ sort: v })}
          >
            <ListSortTrigger />
            <SelectContent>
              <SelectItem value="dueAt">Due soonest first</SelectItem>
              <SelectItem value="-dueAt">Due latest first</SelectItem>
              <SelectItem value="-completedAt">Recently completed</SelectItem>
              <SelectItem value="-createdAt">Newest first</SelectItem>
              <SelectItem value="title">Title A–Z</SelectItem>
            </SelectContent>
          </Select>
        }
        end={
          <>
            {/* The strip above already offers the built-in views, so this menu holds only saved ones. */}
            <SavedViews module="tasks" query={current} onApply={url.replaceAll} />
            <ColumnPicker
              columns={
                wideList ? columns : columns.filter((c) => c.id !== "status" && c.id !== "due")
              }
              isVisible={cols.isVisible}
              onToggle={cols.toggle}
            />
          </>
        }
      />

      {tasks.isPending ? (
        <ListSkeleton label="Loading tasks" rows={6} />
      ) : tasks.isError ? (
        <ListError error={tasks.error} onRetry={() => void tasks.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={CalendarCheck}
          title="All clear"
          description={
            view === "custom"
              ? "No tasks match these filters."
              : "No tasks here. Add follow-ups and callbacks from a lead or contact."
          }
        />
      ) : (
        <>
          {selection.ids.length && !me?.user.isGuest ? (
            <TaskBulkBar ids={selection.ids} onDone={selection.clear} />
          ) : null}
          <div className="overflow-hidden rounded-card border border-border bg-surface shadow-xs">
            {wideList ? (
              <Table framed={false}>
                <TableCaption>Tasks</TableCaption>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead pin="select">
                      <Checkbox
                        aria-label="Select all tasks on this page"
                        checked={
                          allSelected ? true : selection.ids.length ? "indeterminate" : false
                        }
                        onCheckedChange={(v) => selection.setAll(allIds, v === true)}
                      />
                    </TableHead>
                    <TableHead pin="afterSelect">Task</TableHead>
                    {columns
                      .filter((c) => cols.isVisible(c.id))
                      .map((c) => (
                        <TableHead key={c.id}>{c.label}</TableHead>
                      ))}
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((t) => {
                    const due = dueLabel(t.dueAt);
                    const done = t.status === "done";
                    return (
                      <TableRow key={t.id}>
                        <TableCell pin="select">
                          <Checkbox
                            data-row-link
                            aria-label={`Select ${t.title}`}
                            checked={selection.has(t.id)}
                            onCheckedChange={(v) => selection.toggle(t.id, v === true)}
                          />
                        </TableCell>
                        <TableCell pin="afterSelect">
                          <span
                            title={t.title}
                            className={cn(
                              "inline-block max-w-48 truncate align-middle font-medium sm:max-w-64",
                              done ? "text-text-muted line-through" : "text-text",
                            )}
                          >
                            {t.title}
                          </span>
                          {t.source === "cold_email" && t.sourceRef && (
                            <Link
                              className="ml-2 underline"
                              href={"/cold-email/?reply=" + encodeURIComponent(t.sourceRef)}
                            >
                              Read reply
                            </Link>
                          )}{" "}
                          {t.source === "website_enquiry" ? (
                            <span className="ml-2 inline-flex align-middle">
                              <Badge tone="warning">Enquiry</Badge>
                            </span>
                          ) : null}
                        </TableCell>
                        {cols.isVisible("type") ? (
                          <TableCell>{taskTypeLabels[t.type as TaskType]}</TableCell>
                        ) : null}
                        {cols.isVisible("due") ? (
                          <TableCell
                            className={cn(!done && due.overdue && "font-medium text-danger")}
                          >
                            {done ? formatDateTime(t.dueAt) : due.text}
                          </TableCell>
                        ) : null}
                        {cols.isVisible("contact") ? (
                          <TableCell>
                            {t.contact ? (
                              <Link
                                href={`/contacts/detail/?id=${t.contact.id}`}
                                className="text-text hover:text-primary hover:underline"
                              >
                                {t.contact.name}
                              </Link>
                            ) : t.prospect ? (
                              <Link
                                href={`/sourcing/prospects/detail/?id=${t.prospect.id}`}
                                className="text-text hover:text-primary hover:underline"
                              >
                                {t.prospect.name}
                              </Link>
                            ) : (
                              "—"
                            )}
                          </TableCell>
                        ) : null}
                        {cols.isVisible("assignee") ? (
                          <TableCell>{t.assignee.name}</TableCell>
                        ) : null}
                        {cols.isVisible("status") ? (
                          <TableCell>
                            <Badge tone={done ? "success" : due.overdue ? "danger" : "neutral"}>
                              {done ? "Done" : due.overdue ? "Overdue" : "Open"}
                            </Badge>
                          </TableCell>
                        ) : null}
                        {cols.isVisible("created") ? (
                          <TableCell>{formatDate(t.createdAt)}</TableCell>
                        ) : null}
                        <TableCell className="text-right">
                          <DoneToggle task={t} />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            ) : (
              <TasksMobileList rows={rows} selection={selection} visible={cols.isVisible} />
            )}
            <div className="border-t border-border px-5 py-2">
              <Pager
                className="mt-0"
                page={page}
                pageSize={PAGE_SIZE}
                total={total}
                onPage={(p) => url.set({ page: String(p) }, { keepPage: true })}
              />
            </div>
          </div>
        </>
      )}
    </>
  );
}
