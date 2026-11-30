"use client";

import { can, languageLabels, languages, type Language } from "@leadbase/shared";
import {
  Button,
  Checkbox,
  EmptyState,
  Field,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
  cn,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Contact, Plus } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { ContactTasks, NoteForm, TaskForm, Timeline } from "@/components/activity";
import { PageHeader } from "@/components/app-shell";
import { ConsentBadges, StageBadge } from "@/components/crm";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { crmApi, crmKeys, useContact, useTags, type ContactDetail } from "@/lib/crm-api";
import { formatDate, formatPhone, servicesLabel, sourceLabel } from "@/lib/format";
import { ConsentRecords, Duplicates, RecordConsentDialog, StopDialog } from "./contact-panels";

function Section({
  title,
  actions,
  children,
  className,
}: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const id = `sec-${title.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <section
      aria-labelledby={id}
      className={cn("min-w-0 rounded-card border border-border bg-surface p-5", className)}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="text-base font-semibold text-text">
          {title}
        </h2>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  );
}

function useSaveContact(contact: ContactDetail) {
  const qc = useQueryClient();
  return async (body: Record<string, unknown>, message: string) => {
    await crmApi.updateContact({ id: contact.id, ...body });
    await Promise.all([
      qc.invalidateQueries({ queryKey: crmKeys.contact(contact.id) }),
      qc.invalidateQueries({ queryKey: crmKeys.timeline(contact.id) }),
      qc.invalidateQueries({ queryKey: ["contacts"] }),
      qc.invalidateQueries({ queryKey: ["leads"] }),
    ]);
    toast.success(message);
  };
}

/** Name, email, company and language, edited in one small form. */
function ProfileForm({ contact }: { contact: ContactDetail }) {
  const save = useSaveContact(contact);
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({});
  const [language, setLanguage] = useState<Language>(contact.language as Language);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const name = String(data.get("name") ?? "").trim();
    const email = String(data.get("email") ?? "").trim();
    if (!name) {
      setErrors({ name: "Enter a name." });
      return;
    }
    try {
      await save(
        {
          name,
          email: email || null,
          companyName: String(data.get("company") ?? "").trim() || null,
          language,
        },
        "Contact saved",
      );
      setErrors({});
    } catch (err) {
      if (err instanceof ApiError && err.code === "validation_failed")
        setErrors({ name: err.details?.name?.[0], email: err.details?.email?.[0] });
      else toastError(err);
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate className="grid gap-4 sm:grid-cols-2">
      <Field id="c-name" label="Name" error={errors.name}>
        <Input
          id="c-name"
          name="name"
          defaultValue={contact.name}
          maxLength={120}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={errors.name ? "c-name-error" : undefined}
        />
      </Field>
      <Field id="c-email" label="Email" error={errors.email}>
        <Input
          id="c-email"
          name="email"
          type="email"
          defaultValue={contact.email ?? ""}
          maxLength={254}
          aria-invalid={errors.email ? true : undefined}
          aria-describedby={errors.email ? "c-email-error" : undefined}
        />
      </Field>
      <Field id="c-company" label="Company">
        <Input
          id="c-company"
          name="company"
          defaultValue={contact.company?.name ?? ""}
          maxLength={160}
        />
      </Field>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="c-language">Language</Label>
        <Select value={language} onValueChange={(v) => setLanguage(v as Language)}>
          <SelectTrigger id="c-language">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {languages.map((l) => (
              <SelectItem key={l} value={l}>
                {languageLabels[l]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="sm:col-span-2">
        <Button type="submit" size="sm">
          Save contact
        </Button>
      </div>
    </form>
  );
}

function Phones({ contact, canWrite }: { contact: ContactDetail; canWrite: boolean }) {
  const qc = useQueryClient();
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string>();

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!phone.trim()) {
      setError("Enter a phone number.");
      return;
    }
    try {
      await crmApi.addPhone({ id: contact.id, phone: phone.trim(), label: "mobile" });
      setPhone("");
      setError(undefined);
      await qc.invalidateQueries({ queryKey: crmKeys.contact(contact.id) });
      toast.success("Phone added");
    } catch (err) {
      if (err instanceof ApiError && err.details?.phone) setError(err.details.phone[0]);
      else toastError(err);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {contact.phones.length ? (
        <ul className="flex flex-col gap-1">
          {contact.phones.map((p) => (
            <li key={p.id} className="flex items-center gap-2 text-sm">
              <a href={`tel:${p.e164}`} className="font-mono text-primary hover:underline">
                {formatPhone(p.e164)}
              </a>
              <span className="text-13 text-text-muted">
                {p.label}
                {p.primary ? " · primary" : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-13 text-text-muted">No phone numbers.</p>
      )}
      {canWrite ? (
        <form onSubmit={(e) => void add(e)} noValidate className="flex items-start gap-2">
          <div className="flex-1">
            <Field id="c-add-phone" label="Add a phone" error={error}>
              <Input
                id="c-add-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="font-mono"
                maxLength={30}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "c-add-phone-error" : undefined}
              />
            </Field>
          </div>
          <Button
            type="submit"
            variant="secondary"
            size="icon"
            aria-label="Add phone"
            className="mt-[26px]"
          >
            <Plus aria-hidden />
          </Button>
        </form>
      ) : null}
    </div>
  );
}

/** Do not record (§3.4), existing client (§3.1) and tags. */
function Flags({ contact }: { contact: ContactDetail }) {
  const me = useMe().data;
  const tags = useTags();
  const save = useSaveContact(contact);
  const canWrite = me ? can(me.permissions, "contacts.write") : false;
  // Existing client changes who may be called (§3.1), so it needs assign rights.
  const canAssign = me ? can(me.permissions, "contacts.assign") : false;
  const tagIds = contact.tags.map((t) => t.id);

  const run = (body: Record<string, unknown>, message: string) =>
    void save(body, message).catch(toastError);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-2">
        <Checkbox
          id="c-dnr"
          checked={contact.doNotRecord}
          disabled={!canWrite}
          onCheckedChange={(v) =>
            run(
              { doNotRecord: v === true },
              v === true
                ? "Calls with this contact won't be recorded"
                : "Recording follows the call type again",
            )
          }
        />
        <div>
          <Label htmlFor="c-dnr">Do not record calls</Label>
          <p className="text-13 text-text-muted">Overrides every recording rule.</p>
        </div>
      </div>
      <div className="flex items-start gap-2">
        <Checkbox
          id="c-client"
          checked={contact.existingClient}
          disabled={!canAssign}
          onCheckedChange={(v) =>
            run(
              { existingClient: v === true },
              v === true ? "Marked as an existing client" : "No longer an existing client",
            )
          }
        />
        <div>
          <Label htmlFor="c-client">Existing client</Label>
          <p className="text-13 text-text-muted">
            Set automatically when a lead is won. Allows service calls about their own project.
          </p>
        </div>
      </div>
      <fieldset>
        <legend className="mb-2 text-13 font-medium text-text">Tags</legend>
        {tags.data?.tags.length ? (
          <div className="flex flex-wrap gap-3">
            {tags.data.tags.map((t) => (
              <div key={t.id} className="flex items-center gap-2">
                <Checkbox
                  id={`c-tag-${t.id}`}
                  checked={tagIds.includes(t.id)}
                  disabled={!canWrite}
                  onCheckedChange={(v) =>
                    run(
                      { tagIds: v === true ? [...tagIds, t.id] : tagIds.filter((x) => x !== t.id) },
                      "Tags saved",
                    )
                  }
                />
                <Label htmlFor={`c-tag-${t.id}`}>{t.name}</Label>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-13 text-text-muted">No tags yet. Admins add them in Settings.</p>
        )}
      </fieldset>
    </div>
  );
}

export function ContactDetailView() {
  const id = useSearchParams().get("id") ?? "";
  const contact = useContact(id);
  const me = useMe().data;

  if (!id)
    return (
      <EmptyState
        icon={Contact}
        title="No contact chosen"
        description="Open a contact from the Contacts list."
        action={
          <Button asChild variant="secondary">
            <Link href="/contacts/">Go to Contacts</Link>
          </Button>
        }
      />
    );
  if (contact.isPending) return <ListSkeleton label="Loading the contact" rows={6} />;
  if (contact.isError)
    return <ListError error={contact.error} onRetry={() => void contact.refetch()} />;
  const c = contact.data.contact;
  const canWrite = me ? can(me.permissions, "contacts.write") : false;

  return (
    <>
      <Link
        href="/contacts/"
        className="mb-3 inline-flex items-center gap-1 text-13 text-text-muted hover:text-text"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Contacts
      </Link>
      <PageHeader
        title={c.name}
        description={
          <>
            {sourceLabel(c.source)} · Added {formatDate(c.createdAt)} · Owner{" "}
            {c.owner?.name ?? "unassigned"}
          </>
        }
      />
      <div className="mb-5">
        <Duplicates contact={c} />
      </div>
      {/* Below lg the two columns dissolve into one list: how to reach them first, then details. */}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:items-start">
        <div className="contents lg:flex lg:flex-col lg:gap-5">
          {canWrite ? (
            <Section title="Profile" className="order-5 lg:order-none">
              <ProfileForm key={c.id} contact={c} />
            </Section>
          ) : null}
          <Section
            title="Consent"
            className="order-2 lg:order-none"
            actions={
              canWrite ? (
                <>
                  <RecordConsentDialog contact={c} />
                  <StopDialog contact={c} />
                </>
              ) : null
            }
          >
            <ConsentBadges consent={c.consent} />
            {c.suppressed ? (
              <p className="mt-2 text-13 font-medium text-danger">
                This person asked us to stop. Leadbase blocks every call and message to them.
              </p>
            ) : null}
            <div className="mt-4">
              <ConsentRecords contactId={c.id} />
            </div>
          </Section>
          <Section title="Notes" className="order-6 lg:order-none">
            {canWrite ? <NoteForm contactId={c.id} /> : null}
          </Section>
          <Section title="Timeline" className="order-8 lg:order-none">
            <Timeline contactId={c.id} />
          </Section>
        </div>
        <div className="contents lg:flex lg:flex-col lg:gap-5">
          <Section title="Phones" className="order-1 lg:order-none">
            <Phones contact={c} canWrite={canWrite} />
          </Section>
          <Section title="Settings" className="order-7 lg:order-none">
            <Flags contact={c} />
          </Section>
          <Section title="Leads" className="order-3 lg:order-none">
            {c.leads.length ? (
              <ul className="flex flex-col gap-2">
                {c.leads.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center justify-between gap-2">
                    <Link
                      href={`/leads/detail/?id=${l.id}`}
                      className="text-sm text-primary hover:underline"
                    >
                      {servicesLabel(l.serviceInterest)}
                    </Link>
                    <span className="flex items-center gap-2">
                      <StageBadge stage={l.stage} />
                      <span className="text-xs text-text-muted">{formatDate(l.createdAt)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-13 text-text-muted">No leads.</p>
            )}
          </Section>
          <Section title="Tasks" className="order-4 lg:order-none">
            <div className="flex flex-col gap-4">
              <ContactTasks contactId={c.id} />
              {canWrite ? <TaskForm contactId={c.id} /> : null}
            </div>
          </Section>
        </div>
      </div>
    </>
  );
}
