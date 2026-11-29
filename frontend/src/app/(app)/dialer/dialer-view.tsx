"use client";

import { Badge, EmptyState } from "@leadbase/ui";
import { PhoneCall } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { CallButton, LiveCallPanel } from "@/components/calls";
import { ListError, ListSkeleton } from "@/components/list-states";
import { useCurrentCall, useDialerSettings, useQueue, type QueueLead } from "@/lib/calls-api";
import { dueLabel, formatPhone, servicesLabel, stageLabel } from "@/lib/format";

// The dialer (MASTER-PLAN §10, §11.4): the live call panel and the power queue. The queue only
// loads the next lead's details; it never dials. The agent clicks Call for every call, which
// keeps team calls human-dialled rather than A2P (TCCCPR §2(ea)).

function QueueCard({ lead, active }: { lead: QueueLead; active: boolean }) {
  return (
    <article
      aria-label={lead.contact.name}
      className={`flex flex-col gap-3 rounded-card border bg-surface p-5 ${active ? "border-primary" : "border-border"}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={`/leads/detail/?id=${lead.id}`}
          className="text-base font-semibold text-text hover:text-primary hover:underline"
        >
          {lead.contact.name}
        </Link>
        <Badge>{stageLabel(lead.stage)}</Badge>
        {lead.contact.existingClient ? <Badge tone="success">Client</Badge> : null}
        {lead.contact.doNotRecord ? <Badge tone="warning">Do not record</Badge> : null}
        {lead.nextActionAt ? (
          <span className="ml-auto text-13 text-text-muted">
            Next action {dueLabel(lead.nextActionAt).text}
          </span>
        ) : null}
      </div>
      <dl className="grid gap-x-6 gap-y-1 text-13 sm:grid-cols-2">
        <div>
          <dt className="inline text-text-muted">Phone: </dt>
          <dd className="inline font-mono">{formatPhone(lead.e164)}</dd>
        </div>
        <div>
          <dt className="inline text-text-muted">Interest: </dt>
          <dd className="inline">
            {lead.serviceInterest.length ? servicesLabel(lead.serviceInterest) : "Not given"}
          </dd>
        </div>
      </dl>
      {lead.message ? (
        <p className="line-clamp-2 text-13 text-text-muted">“{lead.message}”</p>
      ) : null}
      {active ? <CallButton contactId={lead.contact.id} leadId={lead.id} /> : null}
    </article>
  );
}

export function DialerView() {
  const current = useCurrentCall();
  const queue = useQueue();
  const dialer = useDialerSettings();
  const [index, setIndex] = useState(0);
  // Wrap-up (§13 Dialer): after each call the agent gets a pause before the next lead is offered.
  const callId = current.data?.call?.id ?? null;
  const [lastCall, setLastCall] = useState<string | null>(null);
  const [wrapLeft, setWrapLeft] = useState(0);
  if (callId !== lastCall) {
    if (lastCall && !callId) setWrapLeft(dialer.data?.dialer.wrapUpSeconds ?? 0);
    setLastCall(callId);
  }
  useEffect(() => {
    if (wrapLeft <= 0) return;
    const t = setTimeout(() => setWrapLeft((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [wrapLeft]);
  const busy = Boolean(current.data?.call) || wrapLeft > 0;
  const leads = queue.data?.leads ?? [];
  const callable = leads.filter((l) => !l.block);
  const blocked = leads.filter((l) => l.block);
  const active = callable[Math.min(index, Math.max(callable.length - 1, 0))];

  return (
    <>
      <PageHeader
        title="Dialer"
        description="Your phone rings first; when you answer, the customer is called from the company number."
      />
      <div className="flex flex-col gap-5">
        <LiveCallPanel />
        {wrapLeft > 0 && !current.data?.call ? (
          <p role="status" className="flex items-center gap-3 text-sm text-text-muted">
            Wrap-up: the next lead in {String(wrapLeft)} s.
            <button
              type="button"
              className="text-13 text-primary hover:underline"
              onClick={() => setWrapLeft(0)}
            >
              Skip wrap-up
            </button>
          </p>
        ) : null}
        {queue.isPending ? (
          <ListSkeleton label="Loading the queue" rows={3} />
        ) : queue.isError ? (
          <ListError error={queue.error} onRetry={() => void queue.refetch()} />
        ) : leads.length === 0 ? (
          <EmptyState
            icon={PhoneCall}
            title="No leads to call"
            description="Leads you own that have a phone number appear here, soonest next action first."
          />
        ) : (
          <>
            {!busy && active ? (
              <section aria-label="Next lead" className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-text">
                    Next lead ({String(Math.min(index, callable.length - 1) + 1)} of{" "}
                    {String(callable.length)})
                  </h2>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className="text-13 text-primary hover:underline disabled:text-text-muted disabled:no-underline"
                      disabled={index === 0}
                      onClick={() => setIndex(Math.max(0, index - 1))}
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      className="text-13 text-primary hover:underline disabled:text-text-muted disabled:no-underline"
                      disabled={index >= callable.length - 1}
                      onClick={() => setIndex(index + 1)}
                    >
                      Skip
                    </button>
                  </div>
                </div>
                <QueueCard lead={active} active />
              </section>
            ) : null}
            {blocked.length ? (
              <section aria-label="Blocked leads" className="flex flex-col gap-2">
                <h2 className="text-base font-semibold text-text">Can&apos;t be called now</h2>
                <ul className="flex flex-col divide-y divide-border rounded-card border border-border bg-surface">
                  {blocked.map((l) => (
                    <li key={l.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-4 py-3">
                      <Link
                        href={`/leads/detail/?id=${l.id}`}
                        className="font-medium text-text hover:text-primary hover:underline"
                      >
                        {l.contact.name}
                      </Link>
                      <span className="font-mono text-13 text-text-muted">
                        {formatPhone(l.e164)}
                      </span>
                      <span className="basis-full text-13 text-danger">{l.reason}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
