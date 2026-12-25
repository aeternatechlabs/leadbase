"use client";

import {
  consentBasisLabels,
  consentChannelLabels,
  type ConsentBasis,
  type ConsentChannel,
} from "@leadbase/shared";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Ban, GitMerge, Loader2, ShieldCheck } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ConsentSourceFields } from "@/components/crm";
import { toastError } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import {
  crmApi,
  crmKeys,
  useConsents,
  useDuplicates,
  type ConsentSource,
  type ContactDetail,
} from "@/lib/crm-api";
import { formatDate, formatDateTime, formatPhone } from "@/lib/format";
import { ListError, ListSkeleton } from "@/components/list-states";

function useRefreshContact(id: string) {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: crmKeys.contact(id) }),
      qc.invalidateQueries({ queryKey: crmKeys.consents(id) }),
      qc.invalidateQueries({ queryKey: crmKeys.timeline(id) }),
      qc.invalidateQueries({ queryKey: ["leads"] }),
      qc.invalidateQueries({ queryKey: ["contacts"] }),
    ]);
}

/**
 * Every consent with its evidence (§3.1): channel, purpose, basis, expiry, wording version and
 * source. This is what would go to TRAI's Consent Register if it is ever required.
 */
export function ConsentRecords({ contactId }: { contactId: string }) {
  const consents = useConsents(contactId);
  // Read the clock once per mount, so render stays pure; a reload refreshes expiry states.
  const [now] = useState(() => Date.now());
  if (consents.isPending) return <ListSkeleton label="Loading consent records" rows={2} />;
  if (consents.isError)
    return <ListError error={consents.error} onRetry={() => void consents.refetch()} />;
  if (!consents.data.consents.length)
    return <p className="text-13 text-text-muted">No consent recorded yet.</p>;
  return (
    <ul className="divide-y divide-border">
      {consents.data.consents.map((c) => {
        const expired = c.expiresAt !== null && new Date(c.expiresAt).getTime() <= now;
        const state = c.withdrawnAt ? "Stopped" : expired ? "Expired" : "Active";
        return (
          <li key={c.id} className="py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-text">
                {consentChannelLabels[c.channel as ConsentChannel]}
              </span>
              <Badge tone={c.withdrawnAt ? "danger" : expired ? "warning" : "success"}>
                {state}
              </Badge>
              <span className="text-13 text-text-muted">
                {c.purpose === "promotional" ? "Promotional" : "About their enquiry"}
                {c.basis ? ` · ${consentBasisLabels[c.basis as ConsentBasis]}` : ""}
              </span>
            </div>
            <p className="mt-1 text-13 text-text-muted">
              Given {formatDateTime(c.grantedAt)} via {c.source}
              {c.sourceRef ? ` (${c.sourceRef})` : ""} · wording {c.wordingVersion}
            </p>
            <p className="text-13 text-text-muted">
              {c.withdrawnAt
                ? `Stopped ${formatDateTime(c.withdrawnAt)}`
                : c.expiresAt
                  ? `${expired ? "Expired" : "Valid until"} ${formatDateTime(c.expiresAt)}`
                  : "No fixed expiry"}
              {c.renewedAt ? ` · renewed ${formatDateTime(c.renewedAt)}` : ""}
            </p>
            <details className="mt-1">
              <summary className="cursor-pointer text-13 text-primary">Wording shown</summary>
              <p className="mt-1 whitespace-pre-line rounded-input bg-subtle p-2 text-13 text-text">
                {c.wordingText}
              </p>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

/** Records a consent the customer gave outside the website (§10), with its evidence. */
export function RecordConsentDialog({ contact }: { contact: ContactDetail }) {
  const refresh = useRefreshContact(contact.id);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<ConsentSource>({ channels: [], evidence: "" });
  const [purpose, setPurpose] = useState<"enquiry" | "promotional">("enquiry");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!value.channels.length) {
      setError("Choose at least one channel.");
      return;
    }
    if (value.evidence.trim().length < 10) {
      setError("Say how and when the customer agreed, in at least 10 characters.");
      return;
    }
    setPending(true);
    try {
      await crmApi.recordConsent({
        id: contact.id,
        ...value,
        purpose,
        evidence: value.evidence.trim(),
      });
      await refresh();
      toast.success("Consent recorded");
      setOpen(false);
      setValue({ channels: [], evidence: "" });
      setPurpose("enquiry");
      setError(undefined);
    } catch (err) {
      if (err instanceof ApiError && err.code === "validation_failed") setError(err.message);
      else toastError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button
        variant="secondary"
        size="sm"
        onClick={() => setOpen(true)}
        disabled={contact.suppressed}
      >
        <ShieldCheck aria-hidden />
        Record consent
      </Button>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record consent</DialogTitle>
          <DialogDescription>
            Only record what {contact.name} agreed to in writing or digitally. A verbal yes on a
            call doesn&apos;t count for TRAI.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
          <Field id="rec-consent-purpose" label="Consent type">
            <Select
              value={purpose}
              onValueChange={(v) => {
                const next = v as "enquiry" | "promotional";
                setPurpose(next);
                if (next === "promotional")
                  setValue({ ...value, channels: value.channels.includes("call") ? ["call"] : [] });
              }}
            >
              <SelectTrigger id="rec-consent-purpose" className="w-full max-w-64">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="enquiry">Enquiry follow-up</SelectItem>
                <SelectItem value="promotional">Promotional phone calls</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <ConsentSourceFields
            idPrefix="rec-consent"
            value={value}
            onChange={setValue}
            error={error}
            purpose={purpose}
            channels={purpose === "promotional" ? ["call"] : undefined}
          />
          <DialogFooter>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
              Record consent
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Stop on every channel (§3.2): as easy as giving consent, and it can't be undone from here. */
export function StopDialog({ contact }: { contact: ContactDetail }) {
  const refresh = useRefreshContact(contact.id);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 3) {
      setError("Say why, for example: asked on the phone.");
      return;
    }
    setPending(true);
    try {
      await crmApi.stop({ id: contact.id, reason: reason.trim() });
      await refresh();
      toast.success(`${contact.name} won't be contacted on any channel`);
      setOpen(false);
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  if (contact.suppressed)
    return (
      <Badge tone="danger">
        <Ban aria-hidden />
        Stopped on every channel
      </Badge>
    );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)} className="text-danger">
        <Ban aria-hidden />
        Stop all contact
      </Button>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Stop all contact with {contact.name}?</DialogTitle>
          <DialogDescription>
            Every consent is withdrawn and their phone numbers and email go on the suppression list,
            so no call, WhatsApp or email reaches them from Leadbase. Open leads move to Do not
            contact. Only a compliance admin can lift it.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4">
          <Field id="stop-reason" label="Reason" error={error}>
            <Input
              id="stop-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={200}
              placeholder="For example: asked on the phone not to be contacted"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "stop-reason-error" : undefined}
              autoFocus
            />
          </Field>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setOpen(false)}>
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
  );
}

/** Duplicate suggestions by phone or email, with merge (§10). */
export function Duplicates({ contact }: { contact: ContactDetail }) {
  const dups = useDuplicates(contact.id);
  const refresh = useRefreshContact(contact.id);
  const [merging, setMerging] = useState<{ id: string; name: string } | null>(null);
  const [pending, setPending] = useState(false);

  async function merge() {
    if (!merging) return;
    setPending(true);
    try {
      await crmApi.merge({ id: contact.id, duplicateId: merging.id });
      await refresh();
      toast.success(`Merged ${merging.name} into ${contact.name}`);
      setMerging(null);
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  if (!dups.data?.duplicates.length) return null;
  return (
    <section
      aria-labelledby="dups-title"
      className="rounded-card border border-warning bg-warning-tint p-4"
    >
      <h2 id="dups-title" className="flex items-center gap-2 text-sm font-semibold text-warning">
        <GitMerge aria-hidden className="size-4" />
        Possible duplicates
      </h2>
      <p className="mt-1 text-13 text-text">
        These contacts share a phone number or email with {contact.name}.
      </p>
      <ul className="mt-2 flex flex-col gap-2">
        {dups.data.duplicates.map((d) => (
          <li
            key={d.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-input bg-surface px-3 py-2"
          >
            <span className="text-sm">
              <a
                href={`/contacts/detail/?id=${d.id}`}
                className="font-medium text-primary hover:underline"
              >
                {d.name}
              </a>
              <span className="text-13 text-text-muted">
                {" "}
                · {formatPhone(d.phone)} · {d.email ?? "no email"} · added {formatDate(d.createdAt)}
              </span>
            </span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setMerging({ id: d.id, name: d.name })}
            >
              Merge into this contact
            </Button>
          </li>
        ))}
      </ul>
      <Dialog open={!!merging} onOpenChange={(v) => !v && setMerging(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Merge {merging?.name}?</DialogTitle>
            <DialogDescription>
              Their phones, tags, leads, notes, tasks and consents move to {contact.name}. The other
              record is kept, hidden, so nothing is lost. &quot;Do not record&quot; and
              &quot;existing client&quot; carry over if either record has them.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setMerging(null)}>
              Cancel
            </Button>
            <Button onClick={() => void merge()} disabled={pending}>
              {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
              Merge
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
