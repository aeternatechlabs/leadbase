"use client";

import { leadStageLabels, leadStages, type LeadStage } from "@leadbase/shared";
import { Button, Checkbox, Field, Input, Label, toast } from "@leadbase/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { FreshSessionFields, FreshSessionNotice } from "@/components/fresh-session";
import { InlineAlert } from "@/components/inline-alert";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { ApiError, api } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { crmApi, crmKeys, useCompliance, type Compliance } from "@/lib/crm-api";
import { formatDateTime, formatPhone } from "@/lib/format";

type Suppression = {
  id: string;
  e164: string | null;
  emailKey: string | null;
  reason: string;
  createdAt: string;
};

function StageChecks({
  id,
  selected,
  onChange,
}: {
  id: string;
  selected: LeadStage[];
  onChange: (s: LeadStage[]) => void;
}) {
  return (
    <div className="flex flex-wrap gap-4">
      {leadStages.map((s) => (
        <div key={s} className="flex items-center gap-2">
          <Checkbox
            id={`${id}-${s}`}
            checked={selected.includes(s)}
            onCheckedChange={(on) =>
              onChange(on === true ? [...selected, s] : selected.filter((x) => x !== s))
            }
          />
          <Label htmlFor={`${id}-${s}`}>{leadStageLabels[s]}</Label>
        </div>
      ))}
    </div>
  );
}

function Switch({
  id,
  label,
  hint,
  checked,
  disabled = false,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-3">
      <Checkbox
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(v) => onChange(v === true)}
      />
      <div>
        <Label htmlFor={id}>{label}</Label>
        <p className="text-13 text-text-muted">{hint}</p>
      </div>
    </div>
  );
}

function ComplianceForm({ initial }: { initial: Compliance }) {
  const qc = useQueryClient();
  // "Manual prospect calls" is admin only (§3.1); the API checks the role too.
  const isAdmin = useMe().data?.user.role.name === "Admin";
  const [c, setC] = useState<Compliance>(initial);
  const [number, setNumber] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      await crmApi.setCompliance(c);
      await qc.invalidateQueries({ queryKey: crmKeys.compliance });
      setError(undefined);
      toast.success("Compliance settings saved");
    } catch (err) {
      if (err instanceof ApiError && err.code === "validation_failed")
        setError(Object.values(err.details ?? {})[0]?.[0] ?? err.message);
      else toastError(err);
    } finally {
      setPending(false);
    }
  }

  function addNumber() {
    const digits = number.replace(/[\s()-]/g, "");
    const e164 = digits.startsWith("+") ? digits : `+91${digits.replace(/^0/, "")}`;
    if (!/^\+[1-9]\d{7,14}$/.test(e164)) {
      setError("Enter a test number like +91 98765 43210.");
      return;
    }
    if (!c.testNumbers.includes(e164)) setC({ ...c, testNumbers: [...c.testNumbers, e164] });
    setNumber("");
    setError(undefined);
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate className="flex max-w-3xl flex-col gap-5">
      {error ? <InlineAlert>{error}</InlineAlert> : null}
      <fieldset className="flex flex-col gap-4 rounded-card border border-border bg-surface p-5">
        <legend className="float-left col-span-full w-full text-base font-semibold text-text">
          Calls to real customers
        </legend>
        <InlineAlert tone="info">
          Both stay off until the Phase 9 checks are done: the A2P declaration and Vobiz&apos;s
          written confirmation of which number series may be used, plus the lawyer&apos;s answer on
          TRAI&apos;s Consent Register. Until then calls only go to the test numbers below.
        </InlineAlert>
        <Switch
          id="ai-calls"
          label="AI calls to real customers"
          hint="Every AI call is an A2P call under TCCCPR §2(ea) and needs the A2P declaration first."
          checked={c.aiCallsToCustomers}
          onChange={(v) => setC({ ...c, aiCallsToCustomers: v })}
        />
        <Switch
          id="team-calls"
          label="Team calls to real customers"
          hint="Needs Vobiz's written confirmation of the number series for enquiry follow-ups and client calls."
          checked={c.teamCallsToCustomers}
          onChange={(v) => setC({ ...c, teamCallsToCustomers: v })}
        />
        <Switch
          id="prospect-calls"
          label="Prospect calls"
          hint="Human calls to Apify prospects from the 140-series number, 09:00–21:00 IST. Can be turned on only once the 140-series caller ID is set in Settings → Lead sourcing."
          checked={c.prospectCalls}
          onChange={(v) => setC({ ...c, prospectCalls: v })}
        />
        <Switch
          id="manual-prospect-calls"
          label="Manual prospect calls"
          hint="Management decision, 2 Dec 2026: agents in Manual mode call prospects from their own phones. These calls don't come from the 140-series number; suppression, the calling hours and the attempt limit still apply. Admin only, recorded in the audit log, and flagged for the Phase 9 lawyer review."
          checked={c.manualProspectCalls}
          disabled={!isAdmin}
          onChange={(v) => setC({ ...c, manualProspectCalls: v })}
        />
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-end gap-2">
            <Field id="test-number" label="Test numbers">
              <Input
                id="test-number"
                type="tel"
                value={number}
                onChange={(e) => setNumber(e.target.value)}
                className="w-full font-mono sm:w-56"
              />
            </Field>
            <Button variant="secondary" onClick={addNumber} disabled={!number} className="mb-0.5">
              <Plus aria-hidden />
              Add
            </Button>
          </div>
          {c.testNumbers.length ? (
            <ul className="flex flex-wrap gap-2">
              {c.testNumbers.map((n) => (
                <li
                  key={n}
                  className="flex items-center gap-1 rounded-full bg-subtle py-1 pl-3 pr-1 font-mono text-13 text-text"
                >
                  {formatPhone(n)}
                  <button
                    type="button"
                    aria-label={`Remove ${formatPhone(n)}`}
                    onClick={() =>
                      setC({ ...c, testNumbers: c.testNumbers.filter((x) => x !== n) })
                    }
                    className="rounded-full p-1 text-text-muted hover:bg-border hover:text-text"
                  >
                    <X aria-hidden className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-13 text-text-muted">No test numbers.</p>
          )}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-4 rounded-card border border-border bg-surface p-5">
        <legend className="float-left col-span-full w-full text-base font-semibold text-text">
          Relationship bases (TCCCPR §2(bb))
        </legend>
        <p className="text-13 text-text-muted">
          How long a customer may be contacted on each basis. Pending the Phase 9 lawyer&apos;s
          confirmation; changing these changes who the dialer and AI calls allow.
        </p>
        <div className="flex flex-wrap gap-4">
          <Field
            id="enquiry-days"
            label="Enquiry basis (days)"
            hint="TRAI: 7 days from the latest written or digital enquiry."
          >
            <Input
              id="enquiry-days"
              type="number"
              min={1}
              max={90}
              value={c.enquiryDays}
              onChange={(e) => setC({ ...c, enquiryDays: Number(e.target.value) })}
              className="w-28"
              aria-describedby="enquiry-days-hint"
            />
          </Field>
          <Field
            id="application-days"
            label="Application basis (days)"
            hint="TRAI: 3 months, from Proposal sent."
          >
            <Input
              id="application-days"
              type="number"
              min={1}
              max={365}
              value={c.applicationDays}
              onChange={(e) => setC({ ...c, applicationDays: Number(e.target.value) })}
              className="w-28"
              aria-describedby="application-days-hint"
            />
          </Field>
        </div>
        <div className="flex flex-col gap-2">
          <p className="text-13 font-medium text-text">Stages that start an application basis</p>
          <StageChecks
            id="stage-app"
            selected={c.stageBasis.application}
            onChange={(application) => setC({ ...c, stageBasis: { ...c.stageBasis, application } })}
          />
        </div>
        <div className="flex flex-col gap-2">
          <p className="text-13 font-medium text-text">
            Stages that start an existing relationship (no fixed expiry)
          </p>
          <StageChecks
            id="stage-rel"
            selected={c.stageBasis.relationship}
            onChange={(relationship) =>
              setC({ ...c, stageBasis: { ...c.stageBasis, relationship } })
            }
          />
        </div>
      </fieldset>
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
          Save compliance settings
        </Button>
        <p className="mt-2 text-13 text-text-muted">
          Saving needs a recent sign-in, and every change is in the audit log.
        </p>
      </div>
    </form>
  );
}

function Suppressions() {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: crmKeys.suppressions,
    queryFn: () => api<{ suppressions: Suppression[] }>("/api/suppressions"),
  });

  async function lift(s: Suppression) {
    try {
      await api(`/api/suppressions/${s.id}`, { method: "DELETE" });
      await qc.invalidateQueries({ queryKey: crmKeys.suppressions });
      toast.success("Removed from the suppression list");
    } catch (err) {
      toastError(err);
    }
  }

  return (
    <section aria-labelledby="supp-title" className="mt-8 max-w-3xl">
      <h2 id="supp-title" className="mb-1 text-base font-semibold text-text">
        Suppression list
      </h2>
      <p className="mb-3 text-13 text-text-muted">
        Numbers and emails that asked us to stop. Leadbase checks this before every call and
        message. Remove one only if the customer asked to be contacted again, in writing.
      </p>
      {list.isPending ? (
        <ListSkeleton label="Loading the suppression list" rows={2} />
      ) : list.isError ? (
        <ListError error={list.error} onRetry={() => void list.refetch()} />
      ) : list.data.suppressions.length === 0 ? (
        <p className="text-13 text-text-muted">Nobody has asked to stop yet.</p>
      ) : (
        <ul className="divide-y divide-border rounded-card border border-border bg-surface">
          {list.data.suppressions.map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
            >
              <span className="text-sm">
                <span className="font-mono">{s.e164 ? formatPhone(s.e164) : s.emailKey}</span>
                <span className="block text-13 text-text-muted">
                  {s.reason} · {formatDateTime(s.createdAt)}
                </span>
              </span>
              <Button variant="ghost" size="sm" onClick={() => void lift(s)}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Compliance settings (MASTER-PLAN §3.1, §13): call switches, relationship bases, suppressions. */
export function ComplianceView() {
  const compliance = useCompliance();
  return (
    <>
      <PageHeader
        title="Compliance"
        description="TRAI and DPDP rules Leadbase enforces before any call or message."
      />
      {compliance.isPending ? (
        <ListSkeleton label="Loading compliance settings" />
      ) : compliance.isError ? (
        <ListError error={compliance.error} onRetry={() => void compliance.refetch()} />
      ) : (
        <>
          <FreshSessionNotice />
          <FreshSessionFields>
            <ComplianceForm initial={compliance.data.compliance} />
          </FreshSessionFields>
        </>
      )}
      <FreshSessionFields>
        <Suppressions />
      </FreshSessionFields>
    </>
  );
}
