"use client";

import { can } from "@leadbase/shared";
import {
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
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
import { Building2, Download, MoreHorizontal, Search } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { SavedViews, downloadFromApi } from "@/components/crm";
import { ListError, ListSkeleton } from "@/components/list-states";
import {
  ColumnPicker,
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
import { useAgents, useCompanies, useTags, type CompanyRow } from "@/lib/crm-api";
import { formatDate } from "@/lib/format";
import { useListKeys } from "@/lib/list-keys";
import { useMediaQuery } from "@/lib/use-media";
import { useUrlState } from "@/lib/url-state";

const PAGE_SIZE = 25;

/** Columns users can hide (§12). Name and selection always show. */
const columns = [
  { id: "website", label: "Website" },
  { id: "contacts", label: "Contacts" },
  { id: "clients", label: "Clients" },
  { id: "leads", label: "Leads" },
  { id: "created", label: "Created" },
] as const;

/** Phone layout: name, website, related counts and owner-free facts, then a details disclosure. */
function CompaniesMobileList({
  rows,
  canBulk,
  selection,
  visible,
}: {
  rows: CompanyRow[];
  canBulk: boolean;
  selection: { has: (id: string) => boolean; toggle: (id: string, on: boolean) => void };
  visible: (id: string) => boolean;
}) {
  return (
    <ul aria-label="Companies" className="divide-y divide-border">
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
                <Link
                  href={`/companies/detail/?id=${c.id}`}
                  data-row-link
                  className="block break-words text-sm font-semibold text-text hover:text-primary hover:underline"
                >
                  {c.name}
                </Link>
                {visible("website") && c.website ? (
                  <a
                    href={c.website}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-0.5 block break-all text-13 text-primary hover:underline"
                  >
                    {c.website.replace(/^https?:\/\//, "")}
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                ) : null}
                <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-13 text-text-muted">
                  {visible("contacts") ? (
                    <span>
                      {c.contacts} {c.contacts === 1 ? "contact" : "contacts"}
                    </span>
                  ) : null}
                  {visible("leads") ? (
                    <span>
                      {c.leads} {c.leads === 1 ? "lead" : "leads"}
                    </span>
                  ) : null}
                  {visible("clients") && c.clients ? <span>{c.clients} client</span> : null}
                </p>
              </div>
            </div>
            {visible("created") ? (
              <details className={cn("mt-1", canBulk && "pl-11")}>
                <summary className="inline-flex min-h-11 cursor-pointer items-center text-13 font-medium text-primary">
                  Details
                </summary>
                <p className="pb-1 text-13 text-text">Added {formatDate(c.createdAt)}</p>
              </details>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Companies (MASTER-PLAN §10). What you see follows your contact scope: a company appears when
 * you can see at least one of its contacts, and the counts include only those.
 */
export function CompaniesView() {
  const url = useUrlState();
  const me = useMe().data;
  const companies = useCompanies(url.query);
  const agents = useAgents();
  const tags = useTags();
  const cols = useHiddenColumns("leadbase.companies.columns");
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
  const total = companies.data?.total ?? 0;
  const filtered = url.query.replace(/(^|&)(sort|page)=[^&]*/g, "").length > 0;
  const canExport = me ? can(me.permissions, "data.export") : false;
  const canBulk = me ? can(me.permissions, "contacts.write") : false;
  const rows = companies.data?.companies ?? [];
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
        `${API_URL}/api/companies/export${url.query ? `?${url.query}` : ""}`,
        "companies.csv",
      );
      toast.success("Export downloaded. It is recorded in the audit log.");
    } catch (err) {
      toastError(err);
    }
  }

  return (
    <>
      <PageHeader
        title="Companies"
        description="Organisations your contacts work for, with their people and leads."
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
      <ListToolbar
        search={
          <form role="search" onSubmit={onSearch}>
            <label htmlFor="companies-search" className="sr-only">
              Search companies
            </label>
            <div className="relative">
              <Search
                aria-hidden
                className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted"
              />
              <Input
                id="companies-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name or website…"
                className="h-9 w-full pl-9 sm:w-56"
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
              <SelectTrigger className="h-9 w-auto min-w-32 max-w-64" aria-label="Contact owner">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Any contact owner</SelectItem>
                <SelectItem value="none">Unassigned contacts</SelectItem>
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
                <SelectItem value="yes">Has an existing client</SelectItem>
                <SelectItem value="no">Has a prospect</SelectItem>
              </SelectContent>
            </Select>
            {tags.data?.tags.length ? (
              <Select
                value={url.get("tag") || "any"}
                onValueChange={(v) => url.set({ tag: v === "any" ? null : v })}
              >
                <SelectTrigger className="h-9 w-auto min-w-32 max-w-64" aria-label="Contact tag">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">Any contact tag</SelectItem>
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
        end={
          <>
            <Select
              value={url.get("sort") || "name"}
              onValueChange={(v) => url.set({ sort: v === "name" ? null : v })}
            >
              <SelectTrigger className="h-9 w-auto min-w-32 max-w-64" aria-label="Sort">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="name">Name A–Z</SelectItem>
                <SelectItem value="-name">Name Z–A</SelectItem>
                <SelectItem value="-createdAt">Newest first</SelectItem>
                <SelectItem value="createdAt">Oldest first</SelectItem>
              </SelectContent>
            </Select>
            <SavedViews module="companies" query={url.query} onApply={url.replaceAll} />
            <ColumnPicker columns={columns} isVisible={cols.isVisible} onToggle={cols.toggle} />
          </>
        }
      />

      {companies.isPending ? (
        <ListSkeleton label="Loading companies" rows={6} />
      ) : companies.isError ? (
        <ListError error={companies.error} onRetry={() => void companies.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Building2}
          title={filtered ? "No companies match these filters" : "No companies yet"}
          description={
            filtered
              ? "Try removing a filter or searching for something else."
              : "A company is added when you give a contact or lead a company name."
          }
        />
      ) : (
        <>
          {canBulk && selection.ids.length ? (
            <PeopleBulkBar
              target="companies"
              ids={selection.ids}
              noun={selection.ids.length === 1 ? "company" : "companies"}
              onDone={selection.clear}
            />
          ) : null}
          <div className="overflow-hidden rounded-card border border-border bg-surface shadow-xs">
            {wideList ? (
              <Table framed={false}>
                <TableCaption>Companies</TableCaption>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    {canBulk ? (
                      <TableHead pin="select">
                        <Checkbox
                          aria-label="Select all companies on this page"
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
                        <Link
                          href={`/companies/detail/?id=${c.id}`}
                          data-row-link
                          title={c.name}
                          className="inline-block max-w-48 truncate align-middle font-medium text-text hover:text-primary hover:underline sm:max-w-64"
                        >
                          {c.name}
                        </Link>
                      </TableCell>
                      {cols.isVisible("website") ? (
                        <TableCell className="max-w-56 truncate">
                          {c.website ? (
                            <a
                              href={c.website}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-primary hover:underline"
                            >
                              {c.website.replace(/^https?:\/\//, "")}
                              <span className="sr-only"> (opens in a new tab)</span>
                            </a>
                          ) : (
                            "—"
                          )}
                        </TableCell>
                      ) : null}
                      {cols.isVisible("contacts") ? (
                        <TableCell className="tabular-nums">{c.contacts}</TableCell>
                      ) : null}
                      {cols.isVisible("clients") ? (
                        <TableCell className="tabular-nums">{c.clients}</TableCell>
                      ) : null}
                      {cols.isVisible("leads") ? (
                        <TableCell className="tabular-nums">{c.leads}</TableCell>
                      ) : null}
                      {cols.isVisible("created") ? (
                        <TableCell>{formatDate(c.createdAt)}</TableCell>
                      ) : null}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <CompaniesMobileList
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
