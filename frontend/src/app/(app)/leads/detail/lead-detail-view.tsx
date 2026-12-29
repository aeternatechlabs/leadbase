"use client";

import { can, leadStages, services, type LeadStage } from "@leadbase/shared";
import {
  Avatar,
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  ChipToggle,
  Detail,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, KanbanSquare, Mail, Phone } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { ContactTasks, NoteForm, TaskForm, Timeline } from "@/components/activity";
import { LeadCalls } from "@/components/ai-calls";
import { CallButton, LiveCallPanel } from "@/components/calls";
import { PageHeader } from "@/components/app-shell";
import { ConsentBadges, StageBadge } from "@/components/crm";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { crmApi, crmKeys, useAgents, useContact, useLead, type LeadDetail } from "@/lib/crm-api";
import { useBusinessLines } from "@/lib/sourcing-api";
import {
  formatDate,
  formatDateTime,
  formatPhone,
  formatRupees,
  fromLocalInput,
  servicesLabel,
  sourceLabel,
  stageLabel,
  toLocalInput,
} from "@/lib/format";

function Section({
  title,
  children,
  className,
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  // aria-labelledby takes a space-separated list, so the id must not contain spaces.
  const headingId = `sec-${title.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <Card aria-labelledby={headingId} className={className}>
      <CardHeader>
        <CardTitle id={headingId} tabIndex={-1}>
          {title}
        </CardTitle>
      </CardHeader>
      <CardBody>{children}</CardBody>
    </Card>
  );
}

/** Lost needs a reason (§10). Opened from the stage picker or from the board's "Move to Lost". */
function LostDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onConfirm: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setError("Give a reason the lead was lost.");
      return;
    }
    setPending(true);
    try {
      await onConfirm(reason.trim());
      setReason("");
      setError(undefined);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Mark as lost</DialogTitle>
          <DialogDescription>The reason shows on the lead and in reports.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
          <Field id="lost-reason" label="Why was it lost?" error={error}>
            <Input
              id="lost-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={300}
              placeholder="For example: chose another vendor"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "lost-reason-error" : undefined}
              autoFocus
            />
          </Field>
          <DialogFooter>
            <Button variant="secondary" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" disabled={pending}>
              Mark as lost
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function LeadFields({ lead }: { lead: LeadDetail }) {
  const me = useMe().data;
  const agents = useAgents();
  const qc = useQueryClient();
  const router = useRouter();
  const params = useSearchParams();
  const [lostOpen, setLostOpen] = useState(params.get("lost") === "1");
  const [next, setNext] = useState(toLocalInput(lead.nextActionAt));
  const [value, setValue] = useState(
    lead.valueEstimatePaise === null ? "" : String(lead.valueEstimatePaise / 100),
  );
  const [picked, setPicked] = useState<string[]>(lead.serviceInterest);
  // Save appears only once a field differs from what is stored.
  const nextChanged = next !== toLocalInput(lead.nextActionAt);
  const valueChanged =
    value !== (lead.valueEstimatePaise === null ? "" : String(lead.valueEstimatePaise / 100));
  const canWrite = me ? can(me.permissions, "leads.write") : false;
  const canAssign = me ? can(me.permissions, "leads.assign") : false;
  const isGuest = me?.user.isGuest;

  async function save(body: Record<string, unknown>, message: string) {
    try {
      await crmApi.updateLead({ id: lead.id, ...body });
      await Promise.all([
        qc.invalidateQueries({ queryKey: crmKeys.lead(lead.id) }),
        qc.invalidateQueries({ queryKey: ["leads"] }),
        qc.invalidateQueries({ queryKey: crmKeys.contact(lead.contact.id) }),
        qc.invalidateQueries({ queryKey: crmKeys.timeline(lead.contact.id) }),
      ]);
      toast.success(message);
    } catch (err) {
      if (err instanceof ApiError && err.details?.lostReason) setLostOpen(true);
      else toastError(err);
      throw err;
    }
  }

  const lines = useBusinessLines().data?.lines ?? [];
  /** A new line keeps the stage when it has it; otherwise the lead starts at New there. */
  function onLine(lineId: string) {
    if (lineId === lead.businessLine?.id) return;
    const target = lines.find((l) => l.id === lineId);
    const keep = target?.stages.some((s) => s.key === lead.stage);
    void save(
      keep ? { businessLineId: lineId } : { businessLineId: lineId, stage: "new" },
      `Moved to ${target?.name ?? "the new line"}`,
    ).catch(() => undefined);
  }
  function onStage(stage: string) {
    if (stage === lead.stage) return;
    if (stage === "lost") {
      setLostOpen(true);
      return;
    }
    void save({ stage }, `Moved to ${stageLabel(stage)}`).catch(() => undefined);
  }

  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="lead-line">Business line</Label>
          {canWrite && !isGuest ? (
            <Select value={lead.businessLine?.id ?? ""} onValueChange={onLine}>
              <SelectTrigger id="lead-line">
                <SelectValue placeholder="Choose a line" />
              </SelectTrigger>
              <SelectContent>
                {lines.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="text-sm text-text">{lead.businessLine?.name ?? "—"}</p>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="lead-stage">Stage</Label>
          {canWrite ? (
            <Select value={lead.stage} onValueChange={onStage}>
              <SelectTrigger id="lead-stage">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(
                  lines.find((l) => l.id === lead.businessLine?.id)?.stages.map((s) => s.key) ?? [
                    ...leadStages,
                  ]
                ).map((s) => (
                  <SelectItem key={s} value={s}>
                    {stageLabel(s)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <StageBadge stage={lead.stage} />
          )}
          {lead.stage === "lost" && lead.lostReason ? (
            <p className="text-13 text-text-muted">Reason: {lead.lostReason}</p>
          ) : null}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="lead-owner">Owner</Label>
          {canAssign ? (
            <Select
              value={lead.owner?.id ?? "none"}
              onValueChange={(v) =>
                void save(
                  { ownerId: v === "none" ? null : v },
                  v === "none" ? "Lead unassigned" : "Lead reassigned",
                ).catch(() => undefined)
              }
            >
              <SelectTrigger id="lead-owner">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Unassigned</SelectItem>
                {agents.data?.agents.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="text-sm text-text">{lead.owner?.name ?? "Unassigned"}</p>
          )}
        </div>
        {canWrite ? (
          <>
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void save(
                  { nextActionAt: next ? fromLocalInput(next) : null },
                  "Next action saved",
                ).catch(() => undefined);
              }}
            >
              <Field id="lead-next" label="Next action (IST)">
                <Input
                  id="lead-next"
                  type="datetime-local"
                  value={next}
                  onChange={(e) => setNext(e.target.value)}
                />
              </Field>
              {nextChanged ? (
                <Button type="submit" size="sm" className="mb-0.5">
                  Save
                </Button>
              ) : null}
            </form>
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const rupees = value.trim() === "" ? null : Number(value);
                if (rupees !== null && (!Number.isFinite(rupees) || rupees < 0)) {
                  toast.error("Enter the value in rupees, like 150000.");
                  return;
                }
                void save(
                  { valueEstimatePaise: rupees === null ? null : Math.round(rupees * 100) },
                  "Estimated value saved",
                ).catch(() => undefined);
              }}
            >
              <Field id="lead-value" label="Estimated value (₹)">
                <Input
                  id="lead-value"
                  inputMode="numeric"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                />
              </Field>
              {valueChanged ? (
                <Button type="submit" size="sm" className="mb-0.5">
                  Save
                </Button>
              ) : null}
            </form>
          </>
        ) : (
          // Read-only values are a description list; the grid cells come from its children.
          <dl className="contents">
            <Detail label="Next action">{formatDateTime(lead.nextActionAt)}</Detail>
            <Detail label="Estimated value">{formatRupees(lead.valueEstimatePaise)}</Detail>
          </dl>
        )}
      </div>
      {canWrite ? (
        <fieldset className="mt-5 flex flex-col gap-2">
          <legend className="mb-1 text-13 font-medium text-text">Service interest</legend>
          <div className="flex flex-wrap gap-1.5">
            {services.map((s) => {
              const on = picked.includes(s.slug);
              return (
                <ChipToggle
                  key={s.slug}
                  on={on}
                  aria-label={`${s.name}${on ? ", selected" : ""}`}
                  onClick={() => {
                    const nextPicked = on
                      ? picked.filter((p) => p !== s.slug)
                      : [...picked, s.slug];
                    setPicked(nextPicked);
                    void save({ serviceInterest: nextPicked }, "Services saved").catch(() =>
                      setPicked(picked),
                    );
                  }}
                >
                  {on ? <Check aria-hidden className="size-3.5" /> : null}
                  {s.name}
                </ChipToggle>
              );
            })}
          </div>
        </fieldset>
      ) : (
        <dl className="mt-4">
          <Detail label="Service interest">{servicesLabel(lead.serviceInterest)}</Detail>
        </dl>
      )}
      <LostDialog
        open={lostOpen}
        onOpenChange={(v) => {
          setLostOpen(v);
          if (!v && params.get("lost")) router.replace(`/leads/detail/?id=${lead.id}`);
        }}
        onConfirm={async (reason) => {
          await save({ stage: "lost", lostReason: reason }, "Marked as lost");
          setLostOpen(false);
          router.replace(`/leads/detail/?id=${lead.id}`);
        }}
      />
    </>
  );
}

export function LeadDetailView() {
  const id = useSearchParams().get("id") ?? "";
  const lead = useLead(id);
  const me = useMe().data;
  const isGuest = me?.user.isGuest;
  const readable = lead.data?.lead.contactAccess.canRead ?? false;
  const contact = useContact(readable ? (lead.data?.lead.contact.id ?? "") : "");

  if (!id)
    return (
      <EmptyState
        icon={KanbanSquare}
        title="No lead chosen"
        description="Open a lead from the Leads list."
        action={
          <Button asChild variant="secondary">
            <Link href="/leads/">Go to Leads</Link>
          </Button>
        }
      />
    );
  if (lead.isPending) return <ListSkeleton label="Loading the lead" rows={6} />;
  if (lead.isError) return <ListError error={lead.error} onRetry={() => void lead.refetch()} />;
  const l = lead.data.lead;
  // A lead converted onto someone else's contact (5 Dec 2026): the sections that read or write
  // the contact name its owner instead of failing.
  const notMine = (
    <p className="text-13 text-text-muted">
      This contact belongs to {l.contactAccess.owner?.name ?? "another person"}. Ask them or a
      manager.
    </p>
  );

  return (
    <>
      <Link
        href="/leads/"
        className="mb-1 inline-flex min-h-11 w-fit items-center gap-1 text-sm font-medium text-primary hover:underline"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Leads
      </Link>
      <PageHeader
        leading={<Avatar name={l.contact.name} size="lg" />}
        title={l.contact.name}
        description={
          <>
            <StageBadge stage={l.stage} /> {sourceLabel(l.source)} · Created{" "}
            {formatDate(l.createdAt)}
            {l.contact.company ? ` · ${l.contact.company.name}` : ""}
          </>
        }
        actions={
          !isGuest || readable ? (
            <Button asChild variant="secondary">
              <Link href={`/contacts/detail/?id=${l.contact.id}`}>Open contact</Link>
            </Button>
          ) : null
        }
      />
      <nav
        aria-label="On this page"
        className="mb-4 flex flex-wrap gap-x-4 border-y border-border text-13"
      >
        {[
          ["Call", "sec-call"],
          ["Contact and consent", "sec-contact"],
          ["Lead", "sec-lead"],
          ["Tasks", "sec-tasks"],
          ["Notes", "sec-notes"],
          ["Timeline", "sec-timeline"],
          ["Stage history", "sec-stage-history"],
        ]
          .filter(
            ([, section]) =>
              !isGuest || ["sec-contact", "sec-lead", "sec-tasks"].includes(section ?? ""),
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
      {/* Below 1280 the two columns dissolve into one list, ordered by what an agent needs first:
          call, who they are and consent, the lead, tasks, then longer histories. The side column
          scrolls with the page; it is never an independently scrolling rail. */}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] xl:items-start">
        <div className="contents xl:flex xl:flex-col xl:gap-5">
          {!isGuest || (me && can(me.permissions, "dialer.use")) ? (
            <>
              <div className="order-1 empty:hidden xl:order-none">
                <LiveCallPanel />
              </div>
              <Section title="Call" className="order-2 xl:order-none">
                {readable ? <CallButton contactId={l.contact.id} leadId={l.id} /> : notMine}
              </Section>
            </>
          ) : null}
          <Section title="Lead" className="order-4 xl:order-none">
            <LeadFields key={l.updatedAt} lead={l} />
          </Section>
          {l.message ? (
            <Section title="Their message" className="order-5 xl:order-none">
              <p className="whitespace-pre-line break-words text-base leading-6 text-text">
                {l.message}
              </p>
            </Section>
          ) : null}
          {!isGuest ? (
            <>
              <Section title="Notes" className="order-7 xl:order-none">
                {readable ? <NoteForm contactId={l.contact.id} leadId={l.id} /> : notMine}
              </Section>
              <Section title="AI calls" className="order-8 xl:order-none">
                <LeadCalls leadId={l.id} />
              </Section>
              <Section title="Timeline" className="order-9 xl:order-none">
                {readable ? <Timeline contactId={l.contact.id} /> : notMine}
              </Section>
            </>
          ) : null}
        </div>
        <div className="contents xl:flex xl:flex-col xl:gap-5">
          <Section title="Contact" className="order-3 xl:order-none">
            <dl className="flex flex-col gap-3">
              <Detail label="Phone">
                {l.contact.phone ? (
                  <a
                    href={`tel:${l.contact.phone}`}
                    className="inline-flex items-center gap-1.5 font-mono text-primary hover:underline"
                  >
                    <Phone aria-hidden className="size-3.5" />
                    {formatPhone(l.contact.phone)}
                  </a>
                ) : (
                  "—"
                )}
              </Detail>
              <Detail label="Email">
                {l.contact.email ? (
                  <a
                    href={`mailto:${l.contact.email}`}
                    className="inline-flex items-center gap-1.5 text-primary hover:underline"
                  >
                    <Mail aria-hidden className="size-3.5" />
                    {l.contact.email}
                  </a>
                ) : (
                  "—"
                )}
              </Detail>
              <Detail label="Prefers">
                {l.preferredChannel === "phone"
                  ? "Phone call"
                  : l.preferredChannel === "whatsapp"
                    ? "WhatsApp"
                    : l.preferredChannel === "email"
                      ? "Email"
                      : "Not given"}
              </Detail>
            </dl>
            <h3 className="mb-2 mt-4 text-13 font-medium text-text">Consent</h3>
            {!readable ? (
              notMine
            ) : contact.data ? (
              <>
                <ConsentBadges consent={contact.data.contact.consent} />
                {contact.data.contact.suppressed ? (
                  <p className="mt-2 text-13 font-medium text-danger">
                    This person asked us to stop. Don&apos;t contact them.
                  </p>
                ) : null}
              </>
            ) : (
              <p className="text-13 text-text-muted">Loading…</p>
            )}
          </Section>
          <Section title="Tasks" className="order-6 xl:order-none">
            {readable ? (
              <div className="flex flex-col gap-4">
                <ContactTasks contactId={l.contact.id} />
                {!isGuest || (me && can(me.permissions, "leads.write")) ? (
                  <TaskForm contactId={l.contact.id} leadId={l.id} />
                ) : null}
              </div>
            ) : (
              notMine
            )}
          </Section>
          {!isGuest ? (
            <Section title="Stage history" className="order-10 xl:order-none">
              <ol className="flex flex-col gap-2">
                {l.stageHistory
                  .slice()
                  .reverse()
                  .map((h) => (
                    <li key={h.id} className="text-13">
                      <span className="text-text">
                        {h.fromStage ? `${stageLabel(h.fromStage)} → ` : ""}
                        {stageLabel(h.toStage as LeadStage)}
                      </span>
                      <span className="block text-xs text-text-muted">
                        {formatDateTime(h.createdAt)}
                      </span>
                    </li>
                  ))}
              </ol>
            </Section>
          ) : null}
        </div>
      </div>
    </>
  );
}
