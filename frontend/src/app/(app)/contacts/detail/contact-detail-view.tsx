"use client";

import { can, languageLabels, languages, type Language } from "@leadbase/shared";
import {
  Avatar,
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  ChipToggle,
  EmptyState,
  Field,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, Contact, Plus } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { ContactTasks, NoteForm, TaskForm, Timeline } from "@/components/activity";
import { ContactCalls } from "@/components/ai-calls";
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
    <Card aria-labelledby={id} className={className}>
      <CardHeader className="flex-wrap justify-between">
        <CardTitle id={id} tabIndex={-1}>
          {title}
        </CardTitle>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </CardHeader>
      <CardBody>{children}</CardBody>
    </Card>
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
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-text">Do not record calls</p>
          <p className="mt-0.5 text-13 text-text-muted">Overrides every recording rule.</p>
        </div>
        <Switch
          aria-label="Do not record calls"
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
      </div>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium text-text">Existing client</p>
          <p className="mt-0.5 text-13 text-text-muted">
            Set automatically when a lead is won. Allows service calls about their own project.
          </p>
        </div>
        <Switch
          aria-label="Existing client"
          checked={contact.existingClient}
          disabled={!canAssign}
          onCheckedChange={(v) =>
            run(
              { existingClient: v === true },
              v === true ? "Marked as an existing client" : "No longer an existing client",
            )
          }
        />
      </div>
      <fieldset>
        <legend className="mb-2 text-13 font-medium text-text">Tags</legend>
        {tags.data?.tags.length ? (
          <div className="flex flex-wrap gap-1.5">
            {tags.data.tags.map((t) => {
              const on = tagIds.includes(t.id);
              return (
                <ChipToggle
                  key={t.id}
                  on={on}
                  disabled={!canWrite}
                  aria-label={`${t.name}${on ? ", selected" : ""}`}
                  onClick={() =>
                    run(
                      { tagIds: on ? tagIds.filter((x) => x !== t.id) : [...tagIds, t.id] },
                      "Tags saved",
                    )
                  }
                >
                  {on ? <Check aria-hidden className="size-3.5" /> : null}
                  {t.name}
                </ChipToggle>
              );
            })}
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
  const isGuest = me?.user.isGuest;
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
        leading={<Avatar name={c.name} size="lg" />}
        title={c.name}
        description={
          <>
            {sourceLabel(c.source)} · Added {formatDate(c.createdAt)} · Owner{" "}
            {c.owner?.name ?? "unassigned"}
          </>
        }
      />
      <nav
        aria-label="On this page"
        className="mb-4 flex flex-wrap gap-x-4 border-y border-border text-13"
      >
        {[
          ["Phones", "sec-phones"],
          ["Consent", "sec-consent"],
          ["Leads", "sec-leads"],
          ["Tasks", "sec-tasks"],
          ...(canWrite
            ? [
                ["Profile", "sec-profile"],
                ["Notes", "sec-notes"],
              ]
            : []),
          ["Settings", "sec-settings"],
          ["Timeline", "sec-timeline"],
          ...(me && can(me.permissions, "calls.read") ? [["AI calls", "sec-ai-calls"]] : []),
        ]
          .filter(
            ([, section]) =>
              !isGuest ||
              ["sec-phones", "sec-consent", "sec-leads", "sec-tasks"].includes(section ?? ""),
          )
          .map(([label, id]) => (
            <a
              key={id}
              href={`#${id}`}
              className="inline-flex min-h-11 items-center font-medium text-primary hover:underline"
            >
              {label}
            </a>
          ))}
      </nav>
      {!isGuest ? (
        <div className="mb-5">
          <Duplicates contact={c} />
        </div>
      ) : null}
      {/* Below 1280 the two columns dissolve into one list: how to reach them first, then details.
          The side column scrolls with the page; it is never an independently scrolling rail. */}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] xl:items-start">
        <div className="contents xl:flex xl:flex-col xl:gap-5">
          {canWrite ? (
            <Section title="Profile" className="order-5 xl:order-none">
              <ProfileForm key={c.id} contact={c} />
            </Section>
          ) : null}
          <Section
            title="Consent"
            className="order-2 xl:order-none"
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
            {!isGuest ? (
              <div className="mt-4">
                <ConsentRecords contactId={c.id} />
              </div>
            ) : null}
          </Section>
          {!isGuest && canWrite ? (
            <Section title="Notes" className="order-6 xl:order-none">
              <NoteForm contactId={c.id} />
            </Section>
          ) : null}
          {me && can(me.permissions, "calls.read") ? (
            <Section title="AI calls" className="order-8 xl:order-none">
              <ContactCalls contactId={c.id} />
            </Section>
          ) : null}
          {!isGuest ? (
            <Section title="Timeline" className="order-8 xl:order-none">
              <Timeline contactId={c.id} />
            </Section>
          ) : null}
        </div>
        <div className="contents xl:flex xl:flex-col xl:gap-5">
          <Section title="Phones" className="order-1 xl:order-none">
            <Phones contact={c} canWrite={canWrite} />
          </Section>
          {!isGuest ? (
            <Section title="Settings" className="order-7 xl:order-none">
              <Flags contact={c} />
            </Section>
          ) : null}
          <Section title="Leads" className="order-3 xl:order-none">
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
          <Section title="Tasks" className="order-4 xl:order-none">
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
