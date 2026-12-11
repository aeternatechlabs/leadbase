"use client";

import {
  callModeLabels,
  callModes,
  can,
  teamCallBlockLabels,
  websiteRuleLabels,
  websiteRules,
  type CallMode,
  type LineStage,
  type WebsiteRule,
} from "@leadbase/shared";
import {
  Badge,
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
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, Trash2, Users } from "lucide-react";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { FreshSessionFields, FreshSessionNotice } from "@/components/fresh-session";
import { InlineAlert } from "@/components/inline-alert";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import { useMe } from "@/lib/auth";
import {
  sourcingApi,
  useBusinessLines,
  useSourcingAgents,
  useSourcingSettings,
  type BusinessLine,
  type SourcingAgent,
  type SourcingSettings,
} from "@/lib/sourcing-api";

// Settings → Lead sourcing (MASTER-PLAN §13, owner decision 1 Dec 2026). Every change is saved
// through the API, which audits it; saving the settings needs a recent sign-in.

type NumKey = {
  [K in keyof SourcingSettings]: SourcingSettings[K] extends number ? K : never;
}[keyof SourcingSettings];
type TimeKey = "distributionTime" | "searchTime" | "attentionTime";

const numbers: {
  key: NumKey;
  /** A label, or one that names the current value */
  label: string | ((n: number) => string);
  /** A hint, or one that uses the other settings */
  hint?: string | ((s: SourcingSettings) => string);
  step?: string;
  min: number;
}[] = [
  // One number per person, split evenly across their lines (owner decision, 11 Dec 2026).
  {
    key: "dailyLimit",
    label: "Prospects held at once (agents)",
    hint: (s) =>
      `Each working day at ${s.distributionTime}, everyone is topped up to this many untouched prospects. Retries and follow-ups don't count. Someone who works in two lines gets half from each.`,
    min: 0,
  },
  { key: "teamLeadDailyLimit", label: "Prospects held at once (team leads)", min: 0 },
  {
    key: "refillDays",
    label: "Days of prospects to keep ready",
    hint: "Automatic refill tops each line's pool up to this many days for the team.",
    min: 1,
  },
  {
    key: "areaCooldownDays",
    label: "Days before an area is searched again",
    min: 1,
  },
  { key: "getMoreMax", label: "Get-more daily maximum", min: 0 },
  // Ages count working days from Settings → Hours (owner decision, 11 Dec 2026).
  {
    key: "recycleDays",
    label: (n) => `Recycle after ${String(n)} working days`,
    hint: "With no activity and no open next step. Days off and holidays don't count.",
    min: 1,
  },
  { key: "unansweredBeforeClose", label: "Unanswered attempts before close", min: 1 },
  {
    key: "attentionAgeDays",
    label: (n) => `Flag untouched after ${String(n)} working days`,
    hint: "Shown in Needs attention. Days off and holidays don't count.",
    min: 1,
  },
  { key: "defaultMaxPlaces", label: "Default places to search for, per run", min: 1 },
  { key: "pricePer1000Usd", label: "Price per 1,000 places (USD)", step: "0.01", min: 0 },
  {
    key: "filterPricePer1000Usd",
    label: "Filter price per 1,000 places (USD)",
    hint: "Apify's add-on per filter used (category, rating, website, skip closed).",
    step: "0.01",
    min: 0,
  },
  {
    key: "runCapUsd",
    label: "Per-run charge cap (USD)",
    hint: "Apify refuses caps under $0.50 for this actor.",
    step: "0.01",
    min: 0.5,
  },
  { key: "monthlyBudgetUsd", label: "Monthly Apify budget (USD)", step: "0.01", min: 0 },
];
const times: { key: TimeKey; label: string }[] = [
  { key: "distributionTime", label: "Distribution time (IST)" },
  { key: "searchTime", label: "Automatic refill time (IST)" },
  { key: "attentionTime", label: "Needs-attention time (IST)" },
];

/** Shown wherever Automatic is greyed out (§11.5 step 11). */
const LOCKED = teamCallBlockLabels.automatic_unavailable;

function SettingsForm({
  initial,
  isAdmin,
  automaticCalling,
}: {
  initial: SourcingSettings;
  isAdmin: boolean;
  automaticCalling: boolean;
}) {
  const qc = useQueryClient();
  const lines = useBusinessLines().data?.lines ?? [];
  const [s, setS] = useState(initial);
  const [caller, setCaller] = useState(initial.callerId140 ?? "");
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      const digits = caller.replace(/[\s()-]/g, "");
      await sourcingApi.setSettings({ ...s, callerId140: digits || null });
      await qc.invalidateQueries({ queryKey: ["settings"] });
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      setErrors({});
      toast.success("Lead sourcing settings saved");
    } catch (err) {
      if (err instanceof ApiError && err.details) setErrors(err.details);
      else toastError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="flex max-w-3xl flex-col gap-5">
      <fieldset className="grid gap-4 rounded-card border border-border bg-surface p-5 sm:grid-cols-2">
        <legend className="float-left col-span-full w-full text-base font-semibold text-text">
          Distribution and costs
        </legend>
        {numbers.map((n) => (
          <Field
            key={n.key}
            id={`ss-${n.key}`}
            label={typeof n.label === "function" ? n.label(s[n.key]) : n.label}
            hint={typeof n.hint === "function" ? n.hint(s) : n.hint}
            error={errors[n.key]?.[0]}
          >
            <Input
              id={`ss-${n.key}`}
              type="number"
              min={n.min}
              step={n.step ?? "1"}
              value={s[n.key]}
              onChange={(e) => setS({ ...s, [n.key]: Number(e.target.value) })}
              aria-describedby={n.hint ? `ss-${n.key}-hint` : undefined}
              className="w-36"
            />
          </Field>
        ))}
        {times.map((t) => (
          <Field key={t.key} id={`ss-${t.key}`} label={t.label} error={errors[t.key]?.[0]}>
            <Input
              id={`ss-${t.key}`}
              type="time"
              value={s[t.key]}
              onChange={(e) => setS({ ...s, [t.key]: e.target.value })}
              className="w-36"
            />
          </Field>
        ))}
      </fieldset>
      <fieldset className="flex flex-col gap-4 rounded-card border border-border bg-surface p-5">
        <legend className="float-left col-span-full w-full text-base font-semibold text-text">
          Business line for agents
        </legend>
        <Field
          id="ss-line"
          label="Default business line"
          hint="Agents with no line of their own get prospects from this line, and new searches start on it."
          error={errors.defaultLineId?.[0]}
        >
          <Select value={s.defaultLineId} onValueChange={(v) => setS({ ...s, defaultLineId: v })}>
            <SelectTrigger id="ss-line" className="w-72" aria-describedby="ss-line-hint">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {lines.map((l) => (
                <SelectItem key={l.id} value={l.id}>
                  {l.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </fieldset>
      <fieldset className="flex flex-col gap-4 rounded-card border border-border bg-surface p-5">
        <legend className="float-left col-span-full w-full text-base font-semibold text-text">
          Prospect calls
        </legend>
        <Field
          id="ss-140"
          label="140-series caller ID"
          hint="Prospect calls always show this number. It must start with +91140 and be on the company's Vobiz account. Leave empty until it is live."
          error={errors.callerId140?.[0]}
        >
          <Input
            id="ss-140"
            type="tel"
            value={caller}
            onChange={(e) => setCaller(e.target.value)}
            placeholder="+91140XXXXXXX"
            aria-describedby="ss-140-hint"
            className="w-56 font-mono"
          />
        </Field>
        <p className="text-13 text-text-muted">
          The “Prospect calls” switch is in Settings → Compliance and can be turned on once this
          number is set.
        </p>
      </fieldset>
      <fieldset className="flex flex-col gap-4 rounded-card border border-border bg-surface p-5">
        <legend className="float-left col-span-full w-full text-base font-semibold text-text">
          Call modes
        </legend>
        <Field
          id="ss-mode"
          label="Default call mode"
          hint={
            automaticCalling
              ? "Agents with no mode of their own work in this mode. A manager or team lead can set each agent’s mode below."
              : `${LOCKED} Every agent works in Manual until a calling provider is connected.`
          }
          error={errors.defaultCallMode?.[0]}
        >
          <Select
            value={s.defaultCallMode}
            onValueChange={(v) => setS({ ...s, defaultCallMode: v as CallMode })}
          >
            <SelectTrigger id="ss-mode" className="w-56" aria-describedby="ss-mode-hint">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {callModes.map((m) => (
                <SelectItem key={m} value={m} disabled={m === "automatic" && !automaticCalling}>
                  {callModeLabels[m]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <div className="flex items-start gap-3">
          <Checkbox
            id="ss-fallback"
            checked={s.manualFallback}
            onCheckedChange={(v) => setS({ ...s, manualFallback: v === true })}
          />
          <div>
            <Label htmlFor="ss-fallback">
              Allow manual calls when automatic calling is unavailable
            </Label>
            <p className="text-13 text-text-muted">
              When the provider isn’t set up or a call can’t be placed, an agent in Automatic can
              call that prospect from their own phone. Manual prospect calls must be on in Settings
              → Compliance.
            </p>
          </div>
        </div>
      </fieldset>
      {isAdmin ? (
        <fieldset className="flex flex-col gap-2 rounded-card border border-border bg-surface p-5">
          <legend className="float-left col-span-full w-full text-base font-semibold text-text">
            Company-size enrichment
          </legend>
          <div className="flex items-start gap-3">
            <Checkbox
              id="ss-enrich"
              checked={s.companySizeEnrichment}
              onCheckedChange={(v) => setS({ ...s, companySizeEnrichment: v === true })}
            />
            <div>
              <Label htmlFor="ss-enrich">Company-size enrichment</Label>
              <p className="text-13 text-text-muted">
                Off until the Phase 9 lawyer review. While it is off, every run sends 0 enrichment
                records.
              </p>
            </div>
          </div>
        </fieldset>
      ) : null}
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
          Save lead sourcing settings
        </Button>
        <p className="mt-2 text-13 text-text-muted">
          Saving needs a recent sign-in, and every change is in the audit log.
        </p>
      </div>
    </form>
  );
}

function AgentRow({
  a,
  lines,
  automaticCalling,
}: {
  a: SourcingAgent;
  lines: BusinessLine[];
  automaticCalling: boolean;
}) {
  const qc = useQueryClient();
  const [limit, setLimit] = useState(
    a.dailyLimitOverride === null ? "" : String(a.dailyLimitOverride),
  );

  async function update(body: Parameters<typeof sourcingApi.updateAgent>[1], msg: string) {
    try {
      await sourcingApi.updateAgent(a.id, body);
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      toast.success(msg);
    } catch (err) {
      toastError(err);
    }
  }

  return (
    <li className="flex flex-col gap-3 px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-text">{a.name}</span>
        <span className="text-13 text-text-muted">{a.role}</span>
        {a.sourcingPaused ? <Badge tone="warning">Paused</Badge> : null}
        {!a.mobileE164 ? <Badge tone="danger">No mobile set</Badge> : null}
        <Badge tone={a.effectiveCallMode === "manual" ? "neutral" : "primary"}>
          {callModeLabels[a.effectiveCallMode]}
        </Badge>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        {lines.map((l) => (
          <div key={l.id} className="flex items-center gap-2">
            <Checkbox
              id={`al-${a.id}-${l.id}`}
              checked={a.effectiveLineIds.includes(l.id)}
              onCheckedChange={(v) =>
                void update(
                  {
                    businessLineIds:
                      v === true
                        ? [...new Set([...a.effectiveLineIds, l.id])]
                        : a.effectiveLineIds.filter((x) => x !== l.id),
                  },
                  `${a.name}: lines saved`,
                )
              }
            />
            <Label htmlFor={`al-${a.id}-${l.id}`}>{l.name}</Label>
          </div>
        ))}
        <div className="flex items-center gap-2">
          <Checkbox
            id={`ad-${a.id}`}
            checked={a.onDuty}
            onCheckedChange={(v) => void update({ onDuty: v === true }, `${a.name}: on-duty saved`)}
          />
          <Label htmlFor={`ad-${a.id}`}>On duty</Label>
        </div>
        <div className="flex items-center gap-2">
          <Checkbox
            id={`ap-${a.id}`}
            checked={a.sourcingPaused}
            onCheckedChange={(v) =>
              void update(
                { sourcingPaused: v === true },
                v === true ? `${a.name}: paused` : `${a.name}: resumed`,
              )
            }
          />
          <Label htmlFor={`ap-${a.id}`}>Pause sourcing</Label>
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor={`ao-${a.id}`}>Prospects held at once</Label>
          <Input
            id={`ao-${a.id}`}
            type="number"
            min={0}
            max={500}
            value={limit}
            placeholder={String(a.effectiveLimit)}
            onChange={(e) => setLimit(e.target.value)}
            onBlur={() =>
              void update(
                { dailyLimitOverride: limit === "" ? null : Number(limit) },
                `${a.name}: prospects held at once saved`,
              )
            }
            className="h-8 w-24"
          />
        </div>
        <Button
          variant="secondary"
          size="sm"
          title="Moves untouched prospects from others in the same lines to this person, up to their daily limit. Follow-ups never move."
          onClick={() =>
            void (async () => {
              try {
                const res = await sourcingApi.rebalance(a.id);
                await qc.invalidateQueries({ queryKey: ["sourcing"] });
                toast.success(
                  (res.moved
                    ? `${a.name}: ${String(res.moved)} prospects moved to them.`
                    : `${a.name}: nothing to move (they are full, or nobody holds spare prospects).`) +
                    (res.inCall
                      ? ` ${String(res.inCall)} left with their owner: in a call now.`
                      : ""),
                );
              } catch (err) {
                toastError(err);
              }
            })()
          }
        >
          Rebalance
        </Button>
        <div className="flex items-center gap-2">
          <Label htmlFor={`am-${a.id}`}>Call mode</Label>
          <Select
            value={a.callMode ?? "default"}
            disabled={!a.canSetCallMode}
            onValueChange={(v) =>
              void update(
                { callMode: v === "default" ? null : (v as CallMode) },
                `${a.name}: call mode saved`,
              )
            }
          >
            <SelectTrigger
              id={`am-${a.id}`}
              className="h-8 w-40"
              aria-describedby={`am-${a.id}-hint`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">Default</SelectItem>
              {callModes.map((m) => (
                <SelectItem key={m} value={m} disabled={m === "automatic" && !automaticCalling}>
                  {callModeLabels[m]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span id={`am-${a.id}-hint`} className="text-13 text-text-muted">
            {!a.canSetCallMode
              ? "Your manager or team lead sets your call mode."
              : !automaticCalling
                ? `Automatic is greyed out: ${LOCKED}`
                : null}
          </span>
        </div>
      </div>
    </li>
  );
}

function Agents({ automaticCalling }: { automaticCalling: boolean }) {
  const agents = useSourcingAgents();
  const lines = useBusinessLines();
  return (
    <section aria-labelledby="agents-title" className="mt-8 max-w-4xl">
      <h2 id="agents-title" className="mb-1 text-base font-semibold text-text">
        Agents
      </h2>
      <p className="mb-3 text-13 text-text-muted">
        Business lines are what each person sells and decide which prospects they receive; a person
        can have several and sees them in one list with a tab per line. Their reporting team
        (Settings → Users) only decides which team lead manages them. Prospects go out while on duty
        and not paused. Mobile numbers are set in Settings → Calls and dialer.
      </p>
      {agents.isPending || lines.isPending ? (
        <ListSkeleton label="Loading agents" rows={3} />
      ) : agents.isError ? (
        <ListError error={agents.error} onRetry={() => void agents.refetch()} />
      ) : agents.data.agents.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No agents yet"
          description="Invite colleagues with the Lead gen agent role in Settings → Users."
        />
      ) : (
        <ul className="divide-y divide-border rounded-card border border-border bg-surface">
          {agents.data.agents.map((a) => (
            <AgentRow
              key={a.id}
              a={a}
              lines={lines.data?.lines ?? []}
              automaticCalling={automaticCalling}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function LineEditor({ line, onDone }: { line: BusinessLine | null; onDone: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(line?.name ?? "");
  const [stages, setStages] = useState<LineStage[]>(
    line?.stages ?? [
      { key: "new", label: "New", kind: "open" },
      { key: "won", label: "Won", kind: "won" },
      { key: "lost", label: "Lost", kind: "lost" },
    ],
  );
  // Reasons an agent picks for "Not interested", one per line (owner decision, 4 Dec 2026).
  const [reasons, setReasons] = useState(
    (
      line?.lostReasons ?? [
        "Not required",
        "Company too small",
        "Uses another product",
        "Price",
        "Other",
      ]
    ).join("\n"),
  );
  // Which prospects are handed out automatically (owner decision, 5 Dec 2026).
  const [websiteRule, setWebsiteRule] = useState<WebsiteRule>(line?.websiteRule ?? "any");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  const keyOf = (label: string) =>
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
      .replace(/^(\d)/, "s_$1") || "stage";

  async function save(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      const lostReasons = [
        ...new Set(
          reasons
            .split("\n")
            .map((r) => r.trim())
            .filter(Boolean),
        ),
      ];
      if (!lostReasons.length) {
        setError("Add at least one reason for Not interested.");
        return;
      }
      const body = {
        name: name.trim(),
        stages,
        active: line?.active ?? true,
        lostReasons,
        websiteRule,
      };
      if (line) await sourcingApi.updateLine(line.id, body);
      else await sourcingApi.createLine(body);
      await qc.invalidateQueries({ queryKey: ["business-lines"] });
      toast.success("Business line saved");
      onDone();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? (Object.values(err.details ?? {})[0]?.[0] ?? err.message)
          : "Could not save.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={(e) => void save(e)} noValidate className="flex flex-col gap-3 px-4 py-3">
      {error ? <InlineAlert>{error}</InlineAlert> : null}
      <Field id={`ln-${line?.id ?? "new"}`} label="Name">
        <Input
          id={`ln-${line?.id ?? "new"}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-72"
        />
      </Field>
      <Field
        id={`lw-${line?.id ?? "new"}`}
        label="Prospects handed out automatically"
        hint="Distribution, Get more, Rebalance and the automatic refill only use prospects that match. Managers can still assign any prospect by hand."
      >
        <Select value={websiteRule} onValueChange={(v) => setWebsiteRule(v as WebsiteRule)}>
          <SelectTrigger
            id={`lw-${line?.id ?? "new"}`}
            className="w-72"
            aria-describedby={`lw-${line?.id ?? "new"}-hint`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {websiteRules.map((r) => (
              <SelectItem key={r} value={r}>
                {websiteRuleLabels[r]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <ol className="flex flex-col gap-2">
        {stages.map((s, i) => (
          <li key={`${s.key}-${String(i)}`} className="flex flex-wrap items-center gap-2">
            <Input
              aria-label={`Stage ${String(i + 1)} name`}
              value={s.label}
              onChange={(e) => {
                const next = [...stages];
                // Existing keys stay, so leads in a stage keep it when it is renamed.
                next[i] = {
                  ...s,
                  label: e.target.value,
                  key: line?.stages.some((x) => x.key === s.key) ? s.key : keyOf(e.target.value),
                };
                setStages(next);
              }}
              className="h-8 w-56"
            />
            <Select
              value={s.kind}
              onValueChange={(v) => {
                const next = [...stages];
                next[i] = { ...s, kind: v as LineStage["kind"] };
                setStages(next);
              }}
            >
              <SelectTrigger className="h-8 w-32" aria-label={`Stage ${String(i + 1)} type`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="open">Open</SelectItem>
                <SelectItem value="won">Won</SelectItem>
                <SelectItem value="lost">Lost</SelectItem>
              </SelectContent>
            </Select>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Remove stage ${s.label}`}
              onClick={() => setStages(stages.filter((_, j) => j !== i))}
            >
              <Trash2 aria-hidden />
            </Button>
          </li>
        ))}
      </ol>
      <Field
        id={`lr-${line?.id ?? "new"}`}
        label="Reasons for Not interested"
        hint="One per line. Agents pick one when a prospect says no, for example: Already uses PagarBook."
      >
        <textarea
          id={`lr-${line?.id ?? "new"}`}
          value={reasons}
          onChange={(e) => setReasons(e.target.value)}
          rows={5}
          aria-describedby={`lr-${line?.id ?? "new"}-hint`}
          className="w-72 rounded-input border border-border-control bg-surface px-3 py-2 text-sm text-text"
        />
      </Field>
      <div className="flex gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            setStages([
              ...stages,
              { key: `stage_${String(stages.length + 1)}`, label: "", kind: "open" },
            ])
          }
        >
          <Plus aria-hidden />
          Add stage
        </Button>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
          Save line
        </Button>
        <Button variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Lines() {
  const lines = useBusinessLines();
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <section aria-labelledby="lines-title" className="mt-8 max-w-4xl">
      <div className="mb-1 flex items-center justify-between">
        <h2 id="lines-title" className="text-base font-semibold text-text">
          Business lines and their stages
        </h2>
        <Button variant="secondary" size="sm" onClick={() => setEditing("new")}>
          <Plus aria-hidden />
          New line
        </Button>
      </div>
      <p className="mb-3 text-13 text-text-muted">
        A required field on searches, prospects and leads. A stage that leads still use cannot be
        removed.
      </p>
      {lines.isPending ? (
        <ListSkeleton label="Loading business lines" rows={2} />
      ) : lines.isError ? (
        <ListError error={lines.error} onRetry={() => void lines.refetch()} />
      ) : (
        <ul className="divide-y divide-border rounded-card border border-border bg-surface">
          {editing === "new" ? (
            <li>
              <LineEditor line={null} onDone={() => setEditing(null)} />
            </li>
          ) : null}
          {lines.data.lines.map((l) =>
            editing === l.id ? (
              <li key={l.id}>
                <LineEditor line={l} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <li key={l.id} className="flex flex-wrap items-center gap-2 px-4 py-3">
                <span className="font-medium text-text">{l.name}</span>
                <span className="text-13 text-text-muted">
                  {l.stages.map((s) => s.label).join(" → ")}
                </span>
                {l.websiteRule !== "any" ? <Badge>{websiteRuleLabels[l.websiteRule]}</Badge> : null}
                <Button
                  variant="ghost"
                  size="sm"
                  className="ml-auto"
                  onClick={() => setEditing(l.id)}
                >
                  Edit
                </Button>
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  );
}

export function SourcingSettingsView() {
  const settings = useSourcingSettings();
  const me = useMe().data;
  const canSettings = me ? can(me.permissions, "sourcing.settings") : false;
  return (
    <>
      <PageHeader
        title="Lead sourcing"
        description="How prospects are found, shared out and called. Times are IST."
      />
      {settings.isPending ? (
        <ListSkeleton label="Loading lead sourcing settings" />
      ) : settings.isError ? (
        <ListError error={settings.error} onRetry={() => void settings.refetch()} />
      ) : (
        <>
          {!settings.data.apify ? (
            <div className="mb-4 max-w-3xl">
              <InlineAlert>
                Apify is not connected on this server: APIFY_TOKEN is not set.
              </InlineAlert>
            </div>
          ) : null}
          {canSettings ? (
            <>
              <FreshSessionNotice />
              <FreshSessionFields>
                <SettingsForm
                  initial={settings.data.sourcing}
                  isAdmin={me?.user.role.name === "Admin"}
                  automaticCalling={settings.data.automaticCalling}
                />
              </FreshSessionFields>
            </>
          ) : (
            <p className="max-w-3xl text-13 text-text-muted">
              An admin sets the limits, times, budget and 140-series number. You manage your
              team&apos;s agents below.
            </p>
          )}
        </>
      )}
      <Agents automaticCalling={settings.data?.automaticCalling ?? false} />
      {canSettings ? <Lines /> : null}
    </>
  );
}
