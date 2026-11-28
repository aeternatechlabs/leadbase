"use client";

import { can } from "@leadbase/shared";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Field,
  Input,
  cn,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Ban, ChevronDown, ChevronLeft, ChevronRight, Columns3, Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toastError } from "@/lib/admin-api";
import { useMe } from "@/lib/auth";
import { crmApi, useAgents, useTags } from "@/lib/crm-api";

// Shared list tools (MASTER-PLAN §12): column picker, bulk actions on people, and paging. Leads
// has its own bulk bar because it also changes stages.

/** Which columns are hidden. A personal preference, kept in this browser. */
export function useHiddenColumns(storageKey: string) {
  const [hidden, setHidden] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = window.localStorage.getItem(storageKey);
      return saved ? (JSON.parse(saved) as string[]) : [];
    } catch {
      // A broken preference just shows every column.
      return [];
    }
  });
  function toggle(id: string, visible: boolean) {
    const next = visible ? hidden.filter((h) => h !== id) : [...hidden, id];
    setHidden(next);
    window.localStorage.setItem(storageKey, JSON.stringify(next));
  }
  return { isVisible: (id: string) => !hidden.includes(id), toggle };
}

export function ColumnPicker({
  columns,
  isVisible,
  onToggle,
}: {
  columns: readonly { id: string; label: string }[];
  isVisible: (id: string) => boolean;
  onToggle: (id: string, visible: boolean) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="secondary" size="sm">
          <Columns3 aria-hidden />
          Columns
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {columns.map((c) => (
          <DropdownMenuCheckboxItem
            key={c.id}
            checked={isVisible(c.id)}
            onCheckedChange={(on) => onToggle(c.id, on === true)}
          >
            {c.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Bulk assign, tag and stop for contacts, or for the contacts of the selected companies. The API
 * checks each record against the caller's scope; anything outside it is skipped and reported.
 */
export function PeopleBulkBar({
  target,
  ids,
  noun,
  onDone,
}: {
  target: "contacts" | "companies";
  ids: string[];
  noun: string;
  onDone: () => void;
}) {
  const me = useMe().data;
  const agents = useAgents();
  const tags = useTags();
  const qc = useQueryClient();
  const [stopOpen, setStopOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const canAssign = me ? can(me.permissions, "contacts.assign") : false;
  const canWrite = me ? can(me.permissions, "contacts.write") : false;

  async function run(body: Parameters<typeof crmApi.bulkPeople>[1], label: string) {
    setPending(true);
    try {
      const res = await crmApi.bulkPeople(target, body);
      await Promise.all(
        ["contacts", "companies", "leads", "contact", "company"].map((k) =>
          qc.invalidateQueries({ queryKey: [k] }),
        ),
      );
      toast.success(
        res.skipped
          ? `${label} ${res.updated} contacts. ${res.skipped} were outside your access and not changed.`
          : `${label} ${res.updated} contacts.`,
      );
      onDone();
      return true;
    } catch (err) {
      toastError(err);
      return false;
    } finally {
      setPending(false);
    }
  }

  async function stop(e: FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setError("Say why, for example: asked by email to stop.");
      return;
    }
    if (await run({ action: "stop", ids, reason: reason.trim() }, "Stopped all contact with")) {
      setStopOpen(false);
      setReason("");
      setError(undefined);
    }
  }

  return (
    <div
      role="region"
      aria-label="Bulk actions"
      className="mb-3 flex flex-wrap items-center gap-2 rounded-input border border-primary bg-primary-tint px-3 py-2"
    >
      <span className="text-13 font-medium text-primary">
        {ids.length} {noun} selected
      </span>
      {canAssign ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="secondary" size="sm" disabled={pending}>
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
      {canWrite ? (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="secondary" size="sm" disabled={pending}>
                Add tag
                <ChevronDown aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              {tags.data?.tags.map((t) => (
                <DropdownMenuItem
                  key={t.id}
                  onSelect={() =>
                    void run({ action: "tag", ids, tagId: t.id }, `Tagged ${t.name}:`)
                  }
                >
                  {t.name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="secondary"
            size="sm"
            className="text-danger"
            disabled={pending}
            onClick={() => setStopOpen(true)}
          >
            <Ban aria-hidden />
            Stop all contact
          </Button>
        </>
      ) : null}
      <Button variant="ghost" size="sm" onClick={onDone} className="ml-auto">
        Clear selection
      </Button>
      <Dialog open={stopOpen} onOpenChange={setStopOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Stop all contact?</DialogTitle>
            <DialogDescription>
              Every consent of the selected contacts is withdrawn and their phones and emails go on
              the suppression list, so no call, WhatsApp or email reaches them from Leadbase. Only a
              compliance admin can lift it.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void stop(e)} noValidate className="flex flex-col gap-4">
            <Field id="bulk-stop-reason" label="Reason" error={error}>
              <Input
                id="bulk-stop-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={200}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "bulk-stop-reason-error" : undefined}
                autoFocus
              />
            </Field>
            <DialogFooter>
              <Button variant="secondary" onClick={() => setStopOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="danger" disabled={pending}>
                {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
                Stop all contact
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <nav
      aria-label="Pages"
      className="mt-3 flex items-center justify-between text-13 text-text-muted"
    >
      <span className="tabular-nums">
        {total ? (page - 1) * pageSize + 1 : 0}–{Math.min(page * pageSize, total)} of {total}
      </span>
      <div className={cn("flex gap-1", pages === 1 && "invisible")}>
        <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          <ChevronLeft aria-hidden />
          Previous
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={page >= pages}
          onClick={() => onPage(page + 1)}
        >
          Next
          <ChevronRight aria-hidden />
        </Button>
      </div>
    </nav>
  );
}

/** Tracks a selection of row ids that clears whenever the list's query changes. */
export function useSelection(query: string) {
  const [state, setState] = useState<{ query: string; ids: string[] }>({ query, ids: [] });
  const ids = state.query === query ? state.ids : [];
  return {
    ids,
    has: (id: string) => ids.includes(id),
    toggle: (id: string, on: boolean) =>
      setState({ query, ids: on ? [...ids, id] : ids.filter((x) => x !== id) }),
    setAll: (all: string[], on: boolean) => setState({ query, ids: on ? all : [] }),
    clear: () => setState({ query, ids: [] }),
  };
}
