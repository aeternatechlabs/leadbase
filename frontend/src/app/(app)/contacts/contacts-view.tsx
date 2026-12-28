"use client";

import { can } from "@leadbase/shared";
import {
  Avatar,
  Badge,
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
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
} from "@leadbase/ui";
import { Contact, Download, FileUp, MoreHorizontal, Search } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { SavedViews, downloadFromApi } from "@/components/crm";
import { ListError, ListSkeleton } from "@/components/list-states";
import {
  ColumnPicker,
  ListSortTrigger,
  ListToolbar,
  Pager,
  countSet,
  PeopleBulkBar,
  useHiddenColumns,
  useSelection,
} from "@/components/list-tools";
import { toastError } from "@/lib/admin-api";
import { API_URL } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { useAgents, useContacts, useTags, type ContactRow } from "@/lib/crm-api";
import { formatDate, formatPhone, sourceLabel } from "@/lib/format";
import { useListKeys } from "@/lib/list-keys";
import { useMediaQuery } from "@/lib/use-media";
import { useUrlState } from "@/lib/url-state";

const PAGE_SIZE = 25;

/** Columns users can hide (§12). Name and selection always show. */
const columns = [
  { id: "phone", label: "Phone" },
  { id: "email", label: "Email" },
  { id: "company", label: "Company" },
  { id: "owner", label: "Owner" },
  { id: "tags", label: "Tags" },
  { id: "source", label: "Source" },
  { id: "created", label: "Created" },
] as const;

/** Phone layout: identity and status, phone and email, owner, then a disclosure with the rest. */
function ContactsMobileList({
  rows,
  canBulk,
  selection,
  visible,
}: {
  rows: ContactRow[];
  canBulk: boolean;
  selection: { has: (id: string) => boolean; toggle: (id: string, on: boolean) => void };
  visible: (id: string) => boolean;
}) {
  return (
    <ul aria-label="Contacts" className="divide-y divide-border">
      {rows.map((c) => {
        const selected = selection.has(c.id);
        return (
          <li
            key={c.id}
            data-state={selected ? "selected" : undefined}
            className={cn("px-4 py-3", selected && "bg-primary-tint")}
          >
            <div className="flex items-start gap-3">
              {canBulk ? (
                <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
                  <Checkbox
                    aria-label={`Select ${c.name}`}
                    checked={selected}
                    onCheckedChange={(v) => selection.toggle(c.id, v === true)}
                  />
                </label>
              ) : null}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Avatar name={c.name} size="sm" />
                  <Link
                    href={`/contacts/detail/?id=${c.id}`}
                    data-row-link
                    className="break-words text-sm font-semibold text-text hover:text-primary hover:underline"
                  >
                    {c.name}
                  </Link>
                  {c.existingClient ? <Badge tone="success">Client</Badge> : null}
                </div>
                <p className="mt-1 flex flex-col gap-0.5 text-13 text-text-muted">
                  {visible("phone") && c.phone ? (
                    <a
                      href={`tel:${c.phone}`}
                      className="w-fit font-mono text-text hover:text-primary hover:underline"
                    >
                      {formatPhone(c.phone)}
                    </a>
                  ) : null}
                  {visible("email") && c.email ? (
                    <a
                      href={`mailto:${c.email}`}
                      className="w-fit break-all text-text hover:text-primary hover:underline"
                    >
                      {c.email}
                    </a>
                  ) : null}
                  {visible("owner") ? (
                    <span className="min-w-0 break-words">{c.owner?.name ?? "Unassigned"}</span>
                  ) : null}
                </p>
              </div>
            </div>
            <details className={cn("mt-1", canBulk && "pl-11")}>
              <summary className="inline-flex min-h-11 cursor-pointer items-center text-13 font-medium text-primary">
                Details
              </summary>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 pt-1 text-13">
                {c.company && visible("company") ? (
                  <>
                    <dt className="text-text-muted">Company</dt>
                    <dd className="break-words text-text">{c.company.name}</dd>
                  </>
                ) : null}
                {c.tags.length && visible("tags") ? (
                  <>
                    <dt className="text-text-muted">Tags</dt>
                    <dd className="flex flex-wrap gap-1">
                      {c.tags.map((t) => (
                        <Badge key={t.id}>{t.name}</Badge>
                      ))}
                    </dd>
                  </>
                ) : null}
                {visible("source") ? (
                  <>
                    <dt className="text-text-muted">Source</dt>
                    <dd className="text-text">{sourceLabel(c.source)}</dd>
                  </>
                ) : null}
                {visible("created") ? (
                  <>
                    <dt className="text-text-muted">Added</dt>
                    <dd className="text-text">{formatDate(c.createdAt)}</dd>
                  </>
                ) : null}
              </dl>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

export function ContactsView() {
  const url = useUrlState();
  const me = useMe().data;
  const contacts = useContacts(url.query);
  const agents = useAgents();
  const tags = useTags();
  const cols = useHiddenColumns("leadbase.contacts.columns");
  const selection = useSelection(url.query);
  const q = url.get("q");
  const [search, setSearch] = useState(q);
  const [seenQ, setSeenQ] = useState(q);
  if (seenQ !== q) {
    setSeenQ(q);
    setSearch(q);
  }
  useListKeys();
  const page = Number(url.get("page") || "1");
  const total = contacts.data?.total ?? 0;
  const filtered = url.query.replace(/(^|&)(sort|page)=[^&]*/g, "").length > 0;
  const canExport = me ? can(me.permissions, "data.export") : false;
  const canBulk = me ? can(me.permissions, "contacts.write") : false;
  // Import creates leads with their contacts, so it needs the same permission as the Import page.
  const canImport = me && !me.user.isGuest ? can(me.permissions, "leads.write") : false;
  const rows = contacts.data?.contacts ?? [];
  const wideList = useMediaQuery("(min-width: 640px)");
  const allIds = rows.map((c) => c.id);
  const allSelected = allIds.length > 0 && allIds.every((id) => selection.has(id));

  function onSearch(e: FormEvent) {
    e.preventDefault();
    url.set({ q: search.trim() || null });
  }

  async function onExport() {
    try {
      await downloadFromApi(
        `${API_URL}/api/contacts/export${url.query ? `?${url.query}` : ""}`,
        "contacts.csv",
      );
      toast.success("Export downloaded. It is recorded in the audit log.");
    } catch (err) {
      toastError(err);
    }
  }

  return (
    <>
      <PageHeader
        title="Contacts"
        description={contacts.data ? `${total} ${total === 1 ? "contact" : "contacts"}` : undefined}
        actions={
          canExport || canImport ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="secondary">
                  <MoreHorizontal aria-hidden />
                  More
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {canExport ? (
                  <DropdownMenuItem onSelect={() => void onExport()}>
                    <Download aria-hidden />
                    Export CSV
                  </DropdownMenuItem>
                ) : null}
                {canImport ? (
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
          ) : undefined
        }
      />
      <ListToolbar
        search={
          <form role="search" onSubmit={onSearch}>
            <label htmlFor="contacts-search" className="sr-only">
              Search contacts
            </label>
            <div className="relative">
              <Search
                aria-hidden
                className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted"
              />
              <Input
                id="contacts-search"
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
            <Select
              value={url.get("owner") || "any"}
              onValueChange={(v) => url.set({ owner: v === "any" ? null : v })}
            >
              <SelectTrigger className="h-9 w-auto min-w-32 max-w-64" aria-label="Owner">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Any owner</SelectItem>
                <SelectItem value="none">Unassigned</SelectItem>
                {agents.data?.agents.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={url.get("client") || "any"}
              onValueChange={(v) => url.set({ client: v === "any" ? null : v })}
            >
              <SelectTrigger className="h-9 w-auto min-w-32 max-w-64" aria-label="Existing client">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Clients and prospects</SelectItem>
                <SelectItem value="yes">Existing clients</SelectItem>
                <SelectItem value="no">Not yet clients</SelectItem>
              </SelectContent>
            </Select>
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
        filterCount={countSet(url, ["owner", "client", "tag"])}
        clear={
          filtered ? (
            <Button variant="ghost" size="sm" onClick={() => url.replaceAll("")}>
              Clear filters
            </Button>
          ) : null
        }
        sort={
          <Select
            value={url.get("sort") || "-createdAt"}
            onValueChange={(v) => url.set({ sort: v === "-createdAt" ? null : v })}
          >
            <ListSortTrigger />
            <SelectContent>
              <SelectItem value="-createdAt">Newest first</SelectItem>
              <SelectItem value="createdAt">Oldest first</SelectItem>
              <SelectItem value="name">Name A–Z</SelectItem>
              <SelectItem value="-name">Name Z–A</SelectItem>
            </SelectContent>
          </Select>
        }
        end={
          <>
            <SavedViews module="contacts" query={url.query} onApply={url.replaceAll} />
            <ColumnPicker columns={columns} isVisible={cols.isVisible} onToggle={cols.toggle} />
          </>
        }
      />

      {contacts.isPending ? (
        <ListSkeleton label="Loading contacts" rows={6} />
      ) : contacts.isError ? (
        <ListError error={contacts.error} onRetry={() => void contacts.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Contact}
          title={filtered ? "No contacts match these filters" : "No contacts yet"}
          description={
            filtered
              ? "Try removing a filter or searching for something else."
              : "Contacts are created with each lead: from the website form, manual entry or import."
          }
        />
      ) : (
        <>
          {canBulk && selection.ids.length ? (
            <PeopleBulkBar
              target="contacts"
              ids={selection.ids}
              noun={selection.ids.length === 1 ? "contact" : "contacts"}
              onDone={selection.clear}
            />
          ) : null}
          <div className="overflow-hidden rounded-card border border-border bg-surface shadow-xs">
            {wideList ? (
              <Table framed={false}>
                <TableCaption>Contacts</TableCaption>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {canBulk ? (
                      <TableHead pin="select">
                        <Checkbox
                          aria-label="Select all contacts on this page"
                          checked={
                            allSelected ? true : selection.ids.length ? "indeterminate" : false
                          }
                          onCheckedChange={(v) => selection.setAll(allIds, v === true)}
                        />
                      </TableHead>
                    ) : null}
                    <TableHead pin={canBulk ? "afterSelect" : "lead"}>Name</TableHead>
                    {columns
                      .filter((c) => cols.isVisible(c.id))
                      .map((c) => (
                        <TableHead key={c.id}>{c.label}</TableHead>
                      ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((c) => (
                    <TableRow key={c.id}>
                      {canBulk ? (
                        <TableCell pin="select">
                          <Checkbox
                            aria-label={`Select ${c.name}`}
                            checked={selection.has(c.id)}
                            onCheckedChange={(v) => selection.toggle(c.id, v === true)}
                          />
                        </TableCell>
                      ) : null}
                      <TableCell pin={canBulk ? "afterSelect" : "lead"}>
                        <span className="flex items-center gap-2.5">
                          <Avatar name={c.name} size="sm" />
                          <Link
                            href={`/contacts/detail/?id=${c.id}`}
                            data-row-link
                            title={c.name}
                            className="inline-block max-w-48 truncate align-middle font-medium text-text hover:text-primary hover:underline sm:max-w-64"
                          >
                            {c.name}
                          </Link>
                          {c.existingClient ? (
                            <Badge tone="success" className="ml-1">
                              Client
                            </Badge>
                          ) : null}
                        </span>
                      </TableCell>
                      {cols.isVisible("phone") ? (
                        <TableCell className="font-mono text-13">{formatPhone(c.phone)}</TableCell>
                      ) : null}
                      {cols.isVisible("email") ? (
                        <TableCell className="max-w-56 truncate">{c.email ?? "—"}</TableCell>
                      ) : null}
                      {cols.isVisible("company") ? (
                        <TableCell>
                          {c.company ? (
                            <Link
                              href={`/companies/detail/?id=${c.company.id}`}
                              className="text-text hover:text-primary hover:underline"
                            >
                              {c.company.name}
                            </Link>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                      ) : null}
                      {cols.isVisible("owner") ? (
                        <TableCell>
                          {c.owner?.name ?? <span className="text-text-muted">Unassigned</span>}
                        </TableCell>
                      ) : null}
                      {cols.isVisible("tags") ? (
                        <TableCell>
                          {c.tags.length ? (
                            <span className="flex flex-wrap gap-1">
                              {c.tags.map((t) => (
                                <Badge key={t.id}>{t.name}</Badge>
                              ))}
                            </span>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                      ) : null}
                      {cols.isVisible("source") ? (
                        <TableCell>{sourceLabel(c.source)}</TableCell>
                      ) : null}
                      {cols.isVisible("created") ? (
                        <TableCell>{formatDate(c.createdAt)}</TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <ContactsMobileList
                rows={rows}
                canBulk={canBulk}
                selection={selection}
                visible={cols.isVisible}
              />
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
