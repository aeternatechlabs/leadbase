"use client";

import { leadStageLabels, leadStages, type LeadStage } from "@leadbase/shared";
import {
  Button,
  ChipToggle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  SettingsCard,
  SettingsRow,
  Switch as Toggle,
  toast,
} from "@leadbase/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Plus, X } from "lucide-react";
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
  selected,
  onChange,
}: {
  selected: LeadStage[];
  onChange: (s: LeadStage[]) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {leadStages.map((s) => {
        const on = selected.includes(s);
        return (
          <ChipToggle
            key={s}
            on={on}
            aria-label={leadStageLabels[s]}
            onClick={() => onChange(on ? selected.filter((x) => x !== s) : [...selected, s])}
          >
            {on ? <Check aria-hidden /> : null}
            {leadStageLabels[s]}
          </ChipToggle>
        );
      })}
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
    <SettingsRow label={label} description={hint} htmlFor={id} className="py-3.5">
      <Toggle
        id={id}
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onCheckedChange={onChange}
      />
    </SettingsRow>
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
      await crmApi.setCompliance({
        ...c,
        sarvamOrdinaryUntil140:
          isAdmin && c.sarvamOrdinaryUntil140 !== initial.sarvamOrdinaryUntil140
            ? c.sarvamOrdinaryUntil140
            : undefined,
      });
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
      <SettingsCard
        title="Calls to real customers"
        description="Calls reach real customers only after the compliance checks below are done."
      >
        <div className="border-b border-border px-5 py-4">
          <InlineAlert tone="info">
            Both stay off until these checks are done: the A2P declaration, Vobiz&apos;s written
            confirmation of which number series may be used, and a lawyer&apos;s answer on
            TRAI&apos;s Consent Register. Until then calls only go to the test numbers below.
          </InlineAlert>
        </div>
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
          hint="Turn on only for customers your selected calling provider is authorized to call. Consent, suppression, hours and attempt limits still apply."
          checked={c.teamCallsToCustomers}
          onChange={(v) => setC({ ...c, teamCallsToCustomers: v })}
        />
        <Switch
          id="ordinary-until-140"
          label="Use ordinary number until 140 is ready"
          hint="Promotional calls use the ordinary number while no 140-series number is set. TRAI treats these as unsolicited commercial calls: the penalty is a 15-day bar on all company lines, and 1 year on a repeat. Admin only. Every change is recorded in the audit log and needs a recent sign-in."
          checked={c.ordinaryUntil140}
          disabled={!isAdmin}
          onChange={(v) => setC({ ...c, ordinaryUntil140: v })}
        />
        <Switch
          id="sarvam-ordinary-until-140"
          label="Allow ordinary number for Sarvam cold AI calls"
          hint="Uses the configured ordinary Sarvam number when no Sarvam 140-series number is set. Customer calling settings and call limits still apply. Admin only."
          checked={c.sarvamOrdinaryUntil140 ?? false}
          disabled={!isAdmin}
          onChange={(v) => setC({ ...c, sarvamOrdinaryUntil140: v })}
        />
        <Switch
          id="prospect-calls"
          label="Prospect calls"
          hint="Human calls to Apify prospects in Automatic mode, during the configured calling hours and staff shift. These are promotional calls. Can be turned on when a 140-series number is set in Settings → Calls → Numbers, or when “Use ordinary number until 140 is ready” is on."
          checked={c.prospectCalls}
          onChange={(v) => setC({ ...c, prospectCalls: v })}
        />
        <Switch
          id="manual-prospect-calls"
          label="Manual prospect calls"
          hint="Agents in Manual mode call prospects from their own phones. These calls do not come from the 140-series number; suppression, calling hours and the attempt limit still apply. Admin only. Every change is recorded in the audit log and needs a recent sign-in."
          checked={c.manualProspectCalls}
          disabled={!isAdmin}
          onChange={(v) => setC({ ...c, manualProspectCalls: v })}
        />
      </SettingsCard>

      <SettingsCard
        title="Test numbers"
        description="Calls only go to these numbers until the switches above are on."
      >
        <div className="flex flex-col gap-2 px-5 py-4">
          <div className="flex flex-wrap items-end gap-2">
            <Field id="test-number" label="Number">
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
      </SettingsCard>

      <SettingsCard
        title="Relationship bases (TCCCPR §2(bb))"
        description="How long a customer may be contacted on each basis. These values are subject to legal confirmation. Changing them changes which calls the dialer and AI calls allow."
      >
        <div className="flex flex-wrap gap-4 px-5 py-4">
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
        <SettingsRow stacked label="Stages that start an application basis">
          <StageChecks
            selected={c.stageBasis.application}
            onChange={(application) => setC({ ...c, stageBasis: { ...c.stageBasis, application } })}
          />
        </SettingsRow>
        <SettingsRow
          stacked
          label="Stages that start an existing relationship"
          description="No fixed expiry on these stages."
        >
          <StageChecks
            selected={c.stageBasis.relationship}
            onChange={(relationship) =>
              setC({ ...c, stageBasis: { ...c.stageBasis, relationship } })
            }
          />
        </SettingsRow>
      </SettingsCard>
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
  // Removing a suppression is consequential, so it asks for confirmation first.
  const [toLift, setToLift] = useState<Suppression | null>(null);
  const list = useQuery({
    queryKey: crmKeys.suppressions,
    queryFn: () => api<{ suppressions: Suppression[] }>("/api/suppressions"),
  });

  async function lift(s: Suppression) {
    try {
      await api(`/api/suppressions/${s.id}`, { method: "DELETE" });
      await qc.invalidateQueries({ queryKey: crmKeys.suppressions });
      toast.success("Removed from the suppression list");
      setToLift(null);
    } catch (err) {
      toastError(err);
      setToLift(null);
    }
  }

  return (
    <SettingsCard
      title="Suppression list"
      description="Numbers and emails that asked us to stop. Leadbase checks this before every call and message. Remove one only if the customer asked to be contacted again, in writing."
      className="mt-8 max-w-2xl"
    >
      {list.isPending ? (
        <div className="px-5 py-4">
          <ListSkeleton label="Loading the suppression list" rows={2} />
        </div>
      ) : list.isError ? (
        <div className="px-5 py-4">
          <ListError error={list.error} onRetry={() => void list.refetch()} />
        </div>
      ) : list.data.suppressions.length === 0 ? (
        <p className="px-5 py-6 text-13 text-text-muted">Nobody has asked to stop yet.</p>
      ) : (
        <ul className="divide-y divide-border">
          {list.data.suppressions.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
              <span className="text-sm">
                <span className="font-mono">{s.e164 ? formatPhone(s.e164) : s.emailKey}</span>
                <span className="block text-13 text-text-muted">
                  {s.reason} · {formatDateTime(s.createdAt)}
                </span>
              </span>
              <Button variant="ghost" size="sm" onClick={() => setToLift(s)}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Dialog open={toLift !== null} onOpenChange={(o) => !o && setToLift(null)}>
        <DialogContent className="max-w-[480px]">
          <DialogHeader>
            <DialogTitle>
              Allow contact with{" "}
              {toLift ? (toLift.e164 ? formatPhone(toLift.e164) : toLift.emailKey) : "this person"}?
            </DialogTitle>
            <DialogDescription>
              Removing them means Leadbase will no longer block calls and messages to this number or
              email. Only do this if the customer asked to be contacted again, in writing.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setToLift(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                if (toLift) void lift(toLift);
              }}
            >
              Remove from suppression list
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsCard>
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
