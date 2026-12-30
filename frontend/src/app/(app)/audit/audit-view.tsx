"use client";

import {
  Badge,
  Button,
  EmptyState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCaption,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@leadbase/ui";
import { useInfiniteQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, ScrollText } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { api } from "@/lib/api";
import { formatDateTime, keys, type AuditEntry } from "@/lib/admin-api";

/** Filter presets. The filter is part of the URL so a view can be shared (MASTER-PLAN §12). */
const filters = [
  { value: "all", label: "All events", action: "" },
  { value: "auth", label: "Sign-ins", action: "auth." },
  { value: "invite", label: "Invites", action: "invite." },
  { value: "user", label: "Users", action: "user." },
  { value: "role", label: "Roles", action: "role." },
  { value: "team", label: "Teams", action: "team." },
  { value: "lead", label: "Leads", action: "lead." },
  { value: "contact", label: "Contacts", action: "contact." },
  { value: "company", label: "Companies", action: "company." },
  { value: "task", label: "Tasks", action: "task." },
  { value: "consent", label: "Consent", action: "consent." },
  { value: "settings", label: "Settings", action: "settings." },
] as const;

const actionLabels: Record<string, string> = {
  "auth.sign_in": "Signed in",
  "auth.sign_in_refused": "Sign-in refused",
  "auth.break_glass_used": "Break-glass sign-in",
  "invite.created": "Invite sent",
  "invite.link_created": "Invite link created",
  "invite.accepted": "Invite accepted",
  "invite.revoked": "Invite revoked",
  "user.created": "User created",
  "user.seeded": "Admin seeded",
  "user.admin_reseeded": "Admin re-seeded",
  "user.updated": "User updated",
  "user.role_changed": "Role changed",
  "user.deactivated": "User deactivated",
  "user.reactivated": "User reactivated",
  "user.break_glass_created": "Break-glass account created",
  "user.break_glass_reset": "Break-glass account reset",
  "role.created": "Role created",
  "role.updated": "Role updated",
  "role.permissions_changed": "Permissions changed",
  "role.deleted": "Role deleted",
  "team.created": "Team created",
  "team.renamed": "Team renamed",
  "team.deleted": "Team deleted",
  "user.duty_changed": "On-duty changed",
  "lead.created": "Lead created",
  "lead.updated": "Lead updated",
  "lead.assigned": "Lead assigned",
  "lead.stage_changed": "Stage changed",
  "lead.exported": "Leads exported",
  "import.completed": "CSV imported",
  "contact.updated": "Contact updated",
  "contact.phone_added": "Phone added",
  "contact.merged": "Contacts merged",
  "contact.assigned": "Contact assigned",
  "contact.exported": "Contacts exported",
  "company.updated": "Company updated",
  "company.exported": "Companies exported",
  "contact.tagged": "Contact tagged",
  "contact.suppressed": "Stopped all contact",
  "consent.recorded": "Consent recorded",
  "suppression.removed": "Suppression removed",
  "note.created": "Note added",
  "task.created": "Task created",
  "task.updated": "Task updated",
  "task.completed": "Task completed",
  "task.reassigned": "Task reassigned",
  "task.exported": "Tasks exported",
  "view.created": "View saved",
  "view.deleted": "View deleted",
  "tag.created": "Tag created",
  "tag.deleted": "Tag deleted",
  "settings.updated": "Settings changed",
};

function tone(action: string) {
  if (
    action === "auth.sign_in_refused" ||
    action === "user.deactivated" ||
    action === "contact.suppressed" ||
    action.endsWith(".deleted")
  )
    return "danger";
  if (action === "auth.break_glass_used" || action.endsWith(".exported")) return "warning";
  if (action.startsWith("auth.")) return "info";
  return "neutral";
}

function summary(e: AuditEntry): string {
  const after = (e.after ?? {}) as Record<string, unknown>;
  const parts = ["email", "name", "reason", "role", "method"]
    .map((k) => (typeof after[k] === "string" ? `${k}: ${after[k] as string}` : null))
    .filter(Boolean);
  return parts.join(" · ");
}

export function AuditView() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const filter = filters.find((f) => f.value === params.get("type")) ?? filters[0];
  const [open, setOpen] = useState<string | null>(null);

  const log = useInfiniteQuery({
    queryKey: keys.audit(filter.value),
    initialPageParam: "",
    queryFn: ({ pageParam }) => {
      const q = new URLSearchParams({ limit: "50" });
      if (filter.action) q.set("action", filter.action);
      if (pageParam) q.set("cursor", pageParam);
      return api<{ entries: AuditEntry[]; nextCursor: string | null }>(`/api/audit?${q}`);
    },
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  function setFilter(value: string) {
    const q = new URLSearchParams(params);
    if (value === "all") q.delete("type");
    else q.set("type", value);
    router.replace(q.size ? `${pathname}?${q}` : pathname);
  }

  const entries = log.data?.pages.flatMap((p) => p.entries) ?? [];

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Every change by a person and every sign-in attempt, newest first."
        actions={
          <Select value={filter.value} onValueChange={setFilter}>
            <SelectTrigger className="w-44" aria-label="Filter events">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {filters.map((f) => (
                <SelectItem key={f.value} value={f.value}>
                  {f.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      />
      {log.isPending ? (
        <ListSkeleton rows={8} label="Loading audit log" />
      ) : log.isError ? (
        <ListError error={log.error} onRetry={() => void log.refetch()} />
      ) : entries.length === 0 ? (
        <EmptyState
          icon={ScrollText}
          title="No events"
          description="Nothing matches this filter yet."
        />
      ) : (
        <>
          <TableCard
            title="Events"
            description={`${entries.length} loaded, newest first`}
            footer={
              log.hasNextPage ? (
                <Button
                  variant="secondary"
                  onClick={() => void log.fetchNextPage()}
                  disabled={log.isFetchingNextPage}
                >
                  {log.isFetchingNextPage ? "Loading…" : "Load older events"}
                </Button>
              ) : null
            }
          >
            <Table framed={false}>
              <TableCaption>Audit log entries</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <span className="sr-only">Details</span>
                  </TableHead>
                  <TableHead>When</TableHead>
                  <TableHead>Event</TableHead>
                  <TableHead>By</TableHead>
                  <TableHead>Details</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {entries.map((e) => {
                  const expanded = open === e.id;
                  return (
                    <Fragment key={e.id}>
                      <TableRow>
                        <TableCell>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="size-7"
                            aria-expanded={expanded}
                            aria-controls={`audit-${e.id}`}
                            aria-label={expanded ? "Hide details" : "Show details"}
                            onClick={() => setOpen(expanded ? null : e.id)}
                          >
                            {expanded ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
                          </Button>
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-13 text-text-muted">
                          {formatDateTime(e.createdAt)}
                        </TableCell>
                        <TableCell>
                          <Badge tone={tone(e.action)}>{actionLabels[e.action] ?? e.action}</Badge>
                        </TableCell>
                        <TableCell>
                          {e.actor ? e.actor.name : <span className="text-text-muted">System</span>}
                        </TableCell>
                        <TableCell className="max-w-md truncate text-13 text-text-muted">
                          {summary(e)}
                        </TableCell>
                      </TableRow>
                      {expanded ? (
                        <TableRow id={`audit-${e.id}`} className="hover:bg-transparent">
                          <TableCell />
                          <TableCell colSpan={4} className="whitespace-normal">
                            <dl className="grid gap-3 py-2 text-13 sm:grid-cols-2">
                              <div>
                                <dt className="font-medium text-text">Before</dt>
                                <dd>
                                  <pre className="mt-1 overflow-x-auto rounded-input bg-subtle p-3 font-mono text-xs text-text">
                                    {JSON.stringify(e.before, null, 2) ?? "—"}
                                  </pre>
                                </dd>
                              </div>
                              <div>
                                <dt className="font-medium text-text">After</dt>
                                <dd>
                                  <pre className="mt-1 overflow-x-auto rounded-input bg-subtle p-3 font-mono text-xs text-text">
                                    {JSON.stringify(e.after, null, 2) ?? "—"}
                                  </pre>
                                </dd>
                              </div>
                              <div className="sm:col-span-2 text-text-muted">
                                {e.entity}
                                {e.entityId ? (
                                  <span className="font-mono"> {e.entityId}</span>
                                ) : null}
                                {e.ip ? (
                                  <>
                                    {" "}
                                    · IP <span className="font-mono">{e.ip}</span>
                                  </>
                                ) : null}
                              </div>
                            </dl>
                          </TableCell>
                        </TableRow>
                      ) : null}
                    </Fragment>
                  );
                })}
              </TableBody>
            </Table>
          </TableCard>
        </>
      )}
    </>
  );
}
