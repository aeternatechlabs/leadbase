"use client";

import { can } from "@leadbase/shared";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Building2 } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { PageHeader } from "@/components/app-shell";
import { StageBadge } from "@/components/crm";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { crmApi, useCompany, type CompanyDetail } from "@/lib/crm-api";
import { formatDate, formatPhone, servicesLabel } from "@/lib/format";
import { useMediaQuery } from "@/lib/use-media";

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = `sec-${title.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-base font-semibold text-text">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Name and website. Editing changes the company for every contact, so it needs "all" scope. */
function CompanyForm({ company }: { company: CompanyDetail }) {
  const qc = useQueryClient();
  const [errors, setErrors] = useState<{ name?: string; website?: string }>({});
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    const website = String(data.get("website") ?? "").trim();
    if (!name) {
      setErrors({ name: "Enter a name." });
      return;
    }
    setPending(true);
    try {
      await crmApi.updateCompany({ id: company.id, name, website: website || null });
      await Promise.all(
        ["company", "companies", "contacts", "contact", "leads", "lead"].map((k) =>
          qc.invalidateQueries({ queryKey: [k] }),
        ),
      );
      setErrors({});
      toast.success("Company saved");
    } catch (err) {
      if (err instanceof ApiError && err.code === "validation_failed")
        setErrors({ name: err.details?.name?.[0], website: err.details?.website?.[0] });
      else toastError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <form onSubmit={(e) => void onSubmit(e)} noValidate className="grid gap-4 p-5 sm:grid-cols-2">
        <Field id="co-name" label="Name" error={errors.name}>
          <Input
            id="co-name"
            name="name"
            defaultValue={company.name}
            maxLength={160}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? "co-name-error" : undefined}
          />
        </Field>
        <Field
          id="co-website"
          label="Website"
          hint="For example https://example.com"
          error={errors.website}
        >
          <Input
            id="co-website"
            name="website"
            type="url"
            defaultValue={company.website ?? ""}
            maxLength={300}
            aria-invalid={errors.website ? true : undefined}
            aria-describedby={errors.website ? "co-website-error" : "co-website-hint"}
          />
        </Field>
        <div className="sm:col-span-2">
          <Button type="submit" size="sm" disabled={pending}>
            Save company
          </Button>
        </div>
      </form>
    </Card>
  );
}

/** The company page (§10): its contacts and leads, limited to what you may see. */
export function CompanyDetailView() {
  const id = useSearchParams().get("id") ?? "";
  const company = useCompany(id);
  const me = useMe().data;
  const wideList = useMediaQuery("(min-width: 640px)");

  if (!id)
    return (
      <>
        <PageHeader title="Company" description="Open a company from the Companies list." />
        <EmptyState
          icon={Building2}
          title="No company chosen"
          description="Choose a company in the list to see its profile, contacts and leads."
          action={
            <Button asChild variant="secondary">
              <Link href="/companies/">Go to Companies</Link>
            </Button>
          }
        />
      </>
    );
  if (company.isPending) return <ListSkeleton label="Loading the company" rows={6} />;
  if (company.isError)
    return <ListError error={company.error} onRetry={() => void company.refetch()} />;
  const c = company.data.company;
  const canEdit = me ? can(me.permissions, "contacts.write", "all") : false;

  return (
    <>
      <Link
        href="/companies/"
        className="mb-3 inline-flex items-center gap-1 text-13 text-text-muted hover:text-text"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Companies
      </Link>
      <PageHeader
        title={c.name}
        description={
          <>
            {c.contacts.length} {c.contacts.length === 1 ? "contact" : "contacts"} ·{" "}
            {c.leads.length} {c.leads.length === 1 ? "lead" : "leads"} · Added{" "}
            {formatDate(c.createdAt)}
            {c.website ? (
              <>
                {" · "}
                <a
                  href={c.website}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary hover:underline"
                >
                  {c.website.replace(/^https?:\/\//, "")}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              </>
            ) : null}
          </>
        }
        actions={
          canEdit ? (
            <Button asChild variant="secondary">
              <a href="#sec-profile">Edit profile</a>
            </Button>
          ) : undefined
        }
      />
      <div className="flex flex-col gap-8">
        <Section title="Contacts">
          {c.contacts.length ? (
            wideList ? (
              <Table>
                <TableCaption>Contacts at {c.name}</TableCaption>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Name</TableHead>
                    <TableHead>Phone</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Owner</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {c.contacts.map((p) => (
                    <TableRow key={p.id}>
                      <TableCell>
                        <Link
                          href={`/contacts/detail/?id=${p.id}`}
                          data-row-link
                          className="font-medium text-text hover:text-primary hover:underline"
                        >
                          {p.name}
                        </Link>
                        {p.existingClient ? (
                          <Badge tone="success" className="ml-2">
                            Client
                          </Badge>
                        ) : null}
                      </TableCell>
                      <TableCell className="font-mono text-13">{formatPhone(p.phone)}</TableCell>
                      <TableCell className="max-w-56 truncate">{p.email ?? "—"}</TableCell>
                      <TableCell>
                        {p.owner?.name ?? <span className="text-text-muted">Unassigned</span>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <ul
                aria-label="Contacts"
                className="divide-y divide-border rounded-card border border-border bg-surface"
              >
                {c.contacts.map((p) => (
                  <li key={p.id} className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/contacts/detail/?id=${p.id}`}
                        className="break-words text-sm font-semibold text-text hover:text-primary hover:underline"
                      >
                        {p.name}
                      </Link>
                      {p.existingClient ? <Badge tone="success">Client</Badge> : null}
                    </div>
                    <p className="mt-1 flex flex-col gap-0.5 text-13 text-text-muted">
                      <a
                        href={`tel:${p.phone}`}
                        className="w-fit font-mono text-text hover:text-primary hover:underline"
                      >
                        {formatPhone(p.phone)}
                      </a>
                      {p.email ? <span className="break-all">{p.email}</span> : null}
                      <span>{p.owner?.name ?? "Unassigned"}</span>
                    </p>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <p className="text-13 text-text-muted">No contacts you can see.</p>
          )}
        </Section>

        <Section title="Leads">
          {c.leads.length ? (
            wideList ? (
              <Table>
                <TableCaption>Leads at {c.name}</TableCaption>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Contact</TableHead>
                    <TableHead>Services</TableHead>
                    <TableHead>Stage</TableHead>
                    <TableHead>Owner</TableHead>
                    <TableHead>Created</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {c.leads.map((l) => (
                    <TableRow key={l.id}>
                      <TableCell>
                        <Link
                          href={`/leads/detail/?id=${l.id}`}
                          className="font-medium text-text hover:text-primary hover:underline"
                        >
                          {l.contact.name}
                        </Link>
                      </TableCell>
                      <TableCell className="max-w-56 truncate">
                        {servicesLabel(l.serviceInterest)}
                      </TableCell>
                      <TableCell>
                        <StageBadge stage={l.stage} />
                      </TableCell>
                      <TableCell>
                        {l.owner?.name ?? <span className="text-text-muted">Unassigned</span>}
                      </TableCell>
                      <TableCell>{formatDate(l.createdAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <ul
                aria-label="Leads"
                className="divide-y divide-border rounded-card border border-border bg-surface"
              >
                {c.leads.map((l) => (
                  <li key={l.id} className="px-4 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                      <Link
                        href={`/leads/detail/?id=${l.id}`}
                        className="break-words text-sm font-semibold text-text hover:text-primary hover:underline"
                      >
                        {l.contact.name}
                      </Link>
                      <StageBadge stage={l.stage} />
                    </div>
                    <dl className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-13">
                      <dt className="text-text-muted">Services</dt>
                      <dd className="break-words text-text">{servicesLabel(l.serviceInterest)}</dd>
                      <dt className="text-text-muted">Owner</dt>
                      <dd className="text-text">{l.owner?.name ?? "Unassigned"}</dd>
                      <dt className="text-text-muted">Created</dt>
                      <dd className="text-text">{formatDate(l.createdAt)}</dd>
                    </dl>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <p className="text-13 text-text-muted">No leads you can see.</p>
          )}
        </Section>

        {canEdit ? (
          <Section title="Profile">
            <CompanyForm key={c.id} company={c} />
          </Section>
        ) : null}
      </div>
    </>
  );
}
