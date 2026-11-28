"use client";

import {
  Badge,
  Button,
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
} from "@leadbase/ui";
import { ChevronLeft, ChevronRight, Contact, Search } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { SavedViews } from "@/components/crm";
import { ListError, ListSkeleton } from "@/components/list-states";
import { useAgents, useContacts, useTags } from "@/lib/crm-api";
import { formatDate, formatPhone, sourceLabel } from "@/lib/format";
import { useListKeys } from "@/lib/list-keys";
import { useUrlState } from "@/lib/url-state";

const PAGE_SIZE = 25;

export function ContactsView() {
  const url = useUrlState();
  const contacts = useContacts(url.query);
  const agents = useAgents();
  const tags = useTags();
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
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const filtered = url.query.replace(/(^|&)(sort|page)=[^&]*/g, "").length > 0;

  function onSearch(e: FormEvent) {
    e.preventDefault();
    url.set({ q: search.trim() || null });
  }

  return (
    <>
      <PageHeader
        title="Contacts"
        description="Everyone who has enquired, with their phones, consent and history."
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <form role="search" onSubmit={onSearch}>
          <label htmlFor="contacts-search" className="sr-only">
            Search contacts
          </label>
          <div className="relative">
            <Search aria-hidden className="absolute left-2.5 top-2.5 size-4 text-text-muted" />
            <Input
              id="contacts-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Name, phone, email…"
              className="h-8 w-56 pl-8"
            />
          </div>
        </form>
        <Select
          value={url.get("owner") || "any"}
          onValueChange={(v) => url.set({ owner: v === "any" ? null : v })}
        >
          <SelectTrigger className="h-8 w-40" aria-label="Owner">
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
          <SelectTrigger className="h-8 w-44" aria-label="Existing client">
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
            <SelectTrigger className="h-8 w-36" aria-label="Tag">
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
        <Select
          value={url.get("sort") || "-createdAt"}
          onValueChange={(v) => url.set({ sort: v === "-createdAt" ? null : v })}
        >
          <SelectTrigger className="h-8 w-40" aria-label="Sort">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="-createdAt">Newest first</SelectItem>
            <SelectItem value="createdAt">Oldest first</SelectItem>
            <SelectItem value="name">Name A–Z</SelectItem>
            <SelectItem value="-name">Name Z–A</SelectItem>
          </SelectContent>
        </Select>
        <SavedViews module="contacts" query={url.query} onApply={url.replaceAll} />
        {filtered ? (
          <Button variant="ghost" size="sm" onClick={() => url.replaceAll("")}>
            Clear filters
          </Button>
        ) : null}
      </div>

      {contacts.isPending ? (
        <ListSkeleton label="Loading contacts" rows={6} />
      ) : contacts.isError ? (
        <ListError error={contacts.error} onRetry={() => void contacts.refetch()} />
      ) : contacts.data.contacts.length === 0 ? (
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
          <Table>
            <TableCaption>Contacts</TableCaption>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Name</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Company</TableHead>
                <TableHead>Owner</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Created</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {contacts.data.contacts.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <Link
                      href={`/contacts/detail/?id=${c.id}`}
                      data-row-link
                      className="font-medium text-text hover:text-primary hover:underline"
                    >
                      {c.name}
                    </Link>
                    {c.existingClient ? (
                      <Badge tone="success" className="ml-2">
                        Client
                      </Badge>
                    ) : null}
                  </TableCell>
                  <TableCell className="font-mono text-13">{formatPhone(c.phone)}</TableCell>
                  <TableCell className="max-w-56 truncate">{c.email ?? "—"}</TableCell>
                  <TableCell>{c.company?.name ?? "—"}</TableCell>
                  <TableCell>
                    {c.owner?.name ?? <span className="text-text-muted">Unassigned</span>}
                  </TableCell>
                  <TableCell>{sourceLabel(c.source)}</TableCell>
                  <TableCell>{formatDate(c.createdAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <nav
            aria-label="Pages"
            className="mt-3 flex items-center justify-between text-13 text-text-muted"
          >
            <span className="tabular-nums">
              {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}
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
        </>
      )}
    </>
  );
}
