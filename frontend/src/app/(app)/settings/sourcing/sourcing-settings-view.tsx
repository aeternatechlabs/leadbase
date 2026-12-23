"use client";
import { Languages, PolicyEditor } from "../../sourcing/b2b";
import Link from "next/link";

import {
  callModeLabels,
  callModes,
  can,
  defaults,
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
  BudgetMeter,
  ChipToggle,
  Dialog,
  DialogTitle,
  DialogTrigger,
  SheetContent,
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
  FieldsetCard,
  Switch,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import {
  CalendarClock,
  Layers3,
  Loader2,
  Network,
  PhoneForwarded,
  Plus,
  Trash2,
  Users,
  Wallet,
  Workflow,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { FreshSessionFields, FreshSessionNotice } from "@/components/fresh-session";
import { InlineAlert } from "@/components/inline-alert";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { api, ApiError } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { useUrlState } from "@/lib/url-state";
import { useUnifiedClock } from "@/lib/unified-api";
import {
  sourcingKeys,
  sourcingApi,
  useBusinessLines,
  useSourcingAgents,
  useSourcingSettings,
  type BusinessLine,
  type SourceApproval,
  type SourceStatus,
  type SourcingAgent,
  type SourcingCapabilities,
  type SourcingSettings,
} from "@/lib/sourcing-api";

// Settings → Lead sourcing (MASTER-PLAN §13, owner decision 1 Dec 2026). Every change is saved
// through the API, which audits it; saving the settings needs a recent sign-in.

type NumKey = {
  [K in keyof SourcingSettings]-?: SourcingSettings[K] extends number ? K : never;
}[keyof SourcingSettings];
type SettingsSection = "sources" | "distribution" | "calling" | "agents" | "lines";

const spendingKeys: NumKey[] = ["pricePer1000Usd", "filterPricePer1000Usd"];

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
    label: "New prospects per agent per day",
    hint: "Across all business lines. Follow-ups and retries are separate.",
    min: 0,
  },
  { key: "teamLeadDailyLimit", label: "New prospects per team lead per day", min: 0 },
  {
    key: "refillDays",
    label: "Reserve stock (days)",
    hint: "Automatic refill tops each line's pool up to this many days for the team.",
    min: 1,
  },
  {
    key: "areaCooldownDays",
    label: "Days before an area is searched again",
    min: 1,
  },
  // Ages count working days from Settings → Hours (owner decision, 11 Dec 2026).
  {
    key: "recycleDays",
    label: "Recycle after (working days)",
    hint: "With no activity and no open next step. Days off and holidays don't count.",
    min: 1,
  },
  { key: "unansweredBeforeClose", label: "Unanswered calls before closing", min: 1 },
  {
    key: "attentionAgeDays",
    label: "Flag untouched after (working days)",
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
    label: "Automatic search charge cap (USD)",
    hint: "Minimum $0.50. Manual searches use their quoted charge.",
    step: "0.01",
    min: 0.5,
  },
  { key: "monthlyBudgetUsd", label: "Monthly automation budget (USD)", step: "0.01", min: 0 },
];
const times: { key: TimeKey; label: string }[] = [
  { key: "distributionTime", label: "Distribution time (IST)" },
  { key: "searchTime", label: "Pool refill time (IST)" },
  { key: "attentionTime", label: "Needs-attention time (IST)" },
];

/** Shown wherever Automatic is greyed out (§11.5 step 11). */
const LOCKED = teamCallBlockLabels.automatic_unavailable;

function SettingsForm({
  initial,
  section,
  onSectionChange,
  isAdmin,
  automaticCalling,
}: {
  initial: SourcingSettings;
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  isAdmin: boolean;
  automaticCalling: boolean;
}) {
  const qc = useQueryClient();
  const lines = useBusinessLines().data?.lines ?? [];
  const [s, setS] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [caller, setCaller] = useState(initial.callerId140 ?? "");
  const [plivoCaller, setPlivoCaller] = useState(initial.plivoCallerId140 ?? "");
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  const [pending, setPending] = useState(false);

  const dirty =
    JSON.stringify({
      ...s,
      callerId140: caller.replace(/[\s()-]/g, "") || null,
      plivoCallerId140: plivoCaller.replace(/[\s()-]/g, "") || null,
    }) !== JSON.stringify(saved);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      const digits = caller.replace(/[\s()-]/g, "");
      const next = {
        ...s,
        callerId140: digits || null,
        plivoCallerId140: plivoCaller.replace(/[\s()-]/g, "") || null,
      };
      await sourcingApi.setSettings(next);
      setSaved(next);
      await qc.invalidateQueries({ queryKey: ["settings"] });
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      setErrors({});
      toast.success("Lead sourcing settings saved");
    } catch (err) {
      if (err instanceof ApiError && err.details) {
        setErrors(err.details);
        const field = Object.keys(err.details)[0];
        const number = numbers.find((n) => n.key === field);
        if (number)
          onSectionChange(
            spendingKeys.includes(number.key)
              ? "sources"
              : ["dailyLimit", "teamLeadDailyLimit"].includes(number.key)
                ? "agents"
                : "distribution",
          );
        else if (times.some((t) => t.key === field)) onSectionChange("distribution");
        else if (field === "callerId140" || field === "plivoCallerId140")
          onSectionChange("calling");
      }
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      noValidate

      className="max-w-4xl space-y-5"
    >
      {section === "sources" || section === "distribution" || section === "agents" ? (
        <>
          {(section === "sources"
            ? [{ title: "Maps pricing", fields: spendingKeys }]
            : section === "agents"
              ? [
                  {
                    title: "Daily new prospects",
                    fields: ["dailyLimit", "teamLeadDailyLimit"] as NumKey[],
                  },
                ]
              : [
                  {
                    title: "Automatic refill and spending",
                    fields: [
                      "runCapUsd",
                      "monthlyBudgetUsd",
                      "refillDays",
                      "defaultMaxPlaces",
                      "areaCooldownDays",
                    ] as NumKey[],
                  },
                  {
                    title: "Prospect follow-up",
                    fields: [
                      "recycleDays",
                      "unansweredBeforeClose",
                      "attentionAgeDays",
                    ] as NumKey[],
                  },
                ]
          ).map(({ title, fields }) => (
            <FieldsetCard key={title} title={title}>
              <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
                {numbers
                  .filter((n) => fields.includes(n.key))
                  .map((n) => (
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
                {fields.includes("dailyLimit") ? (
                  <Field
                    id="ss-holdingLimit"
                    label="Optional maximum untouched queue"
                    hint="Leave blank for no queue limit. Follow-ups and retries are excluded."
                    error={errors.holdingLimit?.[0]}
                  >
                    <Input
                      id="ss-holdingLimit"
                      type="number"
                      min={0}
                      max={10000}
                      placeholder="No limit"
                      value={s.holdingLimit ?? ""}
                      onChange={(event) =>
                        setS({
                          ...s,
                          holdingLimit:
                            event.target.value === "" ? null : Number(event.target.value),
                        })
                      }
                    />
                  </Field>
                ) : null}
              </div>
            </FieldsetCard>
          ))}
          {section === "distribution" ? (
            <FieldsetCard title="Schedules" description="All times are in IST.">
              <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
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
              </div>
            </FieldsetCard>
          ) : null}
        </>
      ) : null}
      {section === "lines" ? (
        <FieldsetCard
          id="default-line"
          title="Business line for agents"
          description="Where an agent without a line of their own gets prospects."
        >
          <Field
            id="ss-line"
            label="Default business line"
            hint="Agents with no line of their own get prospects from this line, and new searches start on it."
            error={errors.defaultLineId?.[0]}
          >
            <Select value={s.defaultLineId} onValueChange={(v) => setS({ ...s, defaultLineId: v })}>
              <SelectTrigger
                id="ss-line"
                className="w-full max-w-72"
                aria-describedby="ss-line-hint"
              >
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
        </FieldsetCard>
      ) : null}
      {section === "calling" ? (
        <>
          <FieldsetCard
            id="prospect-calls"
            title="Prospect calls"
            description="Optional promotional caller IDs. Regular customer calls use the selected provider’s ordinary number."
          >
            <Field
              id="ss-140"
              label="Vobiz 140-series caller ID"
              hint="Leave empty until you have a 140-series number from Vobiz."
              error={errors.callerId140?.[0]}
            >
              <Input
                id="ss-140"
                type="tel"
                value={caller}
                onChange={(e) => setCaller(e.target.value)}
                placeholder="+91140XXXXXXX"
                aria-describedby="ss-140-hint"
                className="w-full max-w-56 font-mono"
              />
            </Field>
            <Field
              id="ss-plivo-140"
              label="Plivo 140-series caller ID"
              hint="Leave empty until you have a 140-series number from Plivo."
              error={errors.plivoCallerId140?.[0]}
            >
              <Input
                id="ss-plivo-140"
                type="tel"
                value={plivoCaller}
                onChange={(e) => setPlivoCaller(e.target.value)}
                placeholder="+91140XXXXXXX"
                aria-describedby="ss-plivo-140-hint"
                className="w-full max-w-56 font-mono"
              />
            </Field>
            <p className="text-13 text-text-muted">
              The “Prospect calls” switch is in Settings → Compliance and can be turned on once this
              number is set.
            </p>
          </FieldsetCard>
          <FieldsetCard
            id="call-modes"
            title="Call modes"
            description="How agents place calls by default, and what happens when calling is down."
          >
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
                <SelectTrigger
                  id="ss-mode"
                  className="w-full max-w-56"
                  aria-describedby="ss-mode-hint"
                >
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
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-text">
                  Allow manual calls when automatic calling is unavailable
                </p>
                <p className="text-13 text-text-muted">
                  When the provider isn’t set up or a call can’t be placed, an agent in Automatic
                  can call that prospect from their own phone. Manual prospect calls must be on in
                  Settings → Compliance.
                </p>
              </div>
              <Switch
                checked={s.manualFallback}
                aria-label="Allow manual calls when automatic calling is unavailable"
                onCheckedChange={(v) => setS({ ...s, manualFallback: v === true })}
              />
            </div>
          </FieldsetCard>
        </>
      ) : null}
      {section === "sources" && isAdmin ? (
        <FieldsetCard
          id="enrichment"
          title="Company-size enrichment"
          description="Adds company size to imported businesses for an additional provider charge."
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-text">Company-size enrichment</p>
            </div>
            <Switch
              checked={s.companySizeEnrichment}
              aria-label="Company-size enrichment"
              onCheckedChange={(v) => setS({ ...s, companySizeEnrichment: v === true })}
            />
          </div>
        </FieldsetCard>
      ) : null}
      {dirty ? (
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 rounded-card border border-border bg-surface px-4 py-3 shadow-xs">
          <Button type="submit" disabled={pending}>
            {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
            Save changes
          </Button>
          <p className="text-13 text-text-muted">Unsaved changes</p>
        </div>
      ) : null}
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
        <Dialog>
          <DialogTrigger asChild>
            <Button variant="secondary" size="sm" className="ml-auto">
              Edit agent
            </Button>
          </DialogTrigger>
          <SheetContent
            side="right"
            aria-describedby={undefined}
            className="gap-5 overflow-y-auto p-6"
          >
            <DialogTitle>{a.name}</DialogTitle>
            <p className="text-13 text-text-muted">Changes save as you edit.</p>
            <div className="space-y-4">
              <Languages
                value={a.workingLanguages ?? []}
                on={(workingLanguages) =>
                  void update({ workingLanguages }, "Working languages saved")
                }
              />
              <fieldset className="flex flex-wrap gap-2">
                <legend className="mb-2 text-sm font-medium">Business lines</legend>
                {lines.map((l) => {
                  const on = a.effectiveLineIds.includes(l.id);
                  return (
                    <ChipToggle
                      key={l.id}
                      on={on}
                      aria-label={`${l.name} for ${a.name}`}
                      onClick={() =>
                        void update(
                          {
                            businessLineIds: on
                              ? a.effectiveLineIds.filter((x) => x !== l.id)
                              : [...new Set([...a.effectiveLineIds, l.id])],
                          },
                          `${a.name}: lines saved`,
                        )
                      }
                    >
                      {l.name}
                    </ChipToggle>
                  );
                })}
              </fieldset>
              <label className="flex items-center gap-2 text-13">
                <Switch
                  checked={a.onDuty}
                  aria-label={`${a.name} on duty`}
                  onCheckedChange={(v) =>
                    void update({ onDuty: v === true }, `${a.name}: on-duty saved`)
                  }
                />
                On duty
              </label>
              <label className="flex items-center gap-2 text-13">
                <Switch
                  checked={a.sourcingPaused}
                  aria-label={`Pause sourcing for ${a.name}`}
                  onCheckedChange={(v) =>
                    void update(
                      { sourcingPaused: v === true },
                      v === true ? `${a.name}: paused` : `${a.name}: resumed`,
                    )
                  }
                />
                Pause sourcing
              </label>
              <div className="flex items-center gap-2">
                <Label htmlFor={`ao-${a.id}`}>Daily new-prospect override</Label>
                <Input
                  id={`ao-${a.id}`}
                  type="number"
                  min={0}
                  max={10000}
                  value={limit}
                  placeholder={String(a.effectiveLimit)}
                  onChange={(e) => setLimit(e.target.value)}
                  onBlur={() =>
                    void update(
                      { dailyLimitOverride: limit === "" ? null : Number(limit) },
                      `${a.name}: daily new-prospect allowance saved`,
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
              <div className="flex flex-col items-start gap-2">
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
                    className="h-8 w-full max-w-40"
                    aria-describedby={`am-${a.id}-hint`}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">Default</SelectItem>
                    {callModes.map((m) => (
                      <SelectItem
                        key={m}
                        value={m}
                        disabled={m === "automatic" && !automaticCalling}
                      >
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
          </SheetContent>
        </Dialog>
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
        <ul className="divide-y divide-border rounded-card border border-border bg-surface shadow-xs">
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
          className="w-full max-w-72"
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
            className="w-full max-w-72"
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
        <ul className="divide-y divide-border rounded-card border border-border bg-surface shadow-xs">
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

const sourceLabels: Record<SourceStatus, string> = {
  ready: "Ready",
  plan_unavailable: "Plan unavailable",
  needs_approval: "Needs approval",
  rates_out_of_date: "Rates out of date",
  not_connected: "Not connected",
  unavailable: "Unavailable",
};

function SourceApprovalForm({
  initial,
  initialRates,
}: {
  initial: SourceApproval | null;
  initialRates: SourcingCapabilities["sourceRates"];
}) {
  const client = useQueryClient();
  const [value, setValue] = useState<SourceApproval>(
    initial ?? {
      approval: "",
      rateDate: "",
      retentionDays: 30,
      maps: false,
      discoverySources: [],
      allowCalls: false,
    },
  );
  const [rates, setRates] = useState(
    initialRates ?? { crafter: defaults.crafter, b2bsearch: defaults.b2bsearch },
  );
  const selected = value.discoverySources ?? [];
  const [busy, setBusy] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      await api("/api/sourcing/v2/source-approval", {
        method: "PUT",
        body: { ...value, discoverySources: selected, rates },
      });
      await Promise.all([
        client.invalidateQueries({ queryKey: sourcingKeys.settings }),
        client.invalidateQueries({ queryKey: ["sourcing"] }),
      ]);
      toast.success("Search source approval saved");
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(event) => void save(event)} className="mt-3 space-y-4">
      <p className="text-13 text-text-muted">
        Record your workspace approval to collect, store and use business data. Use the verified
        rates and the approved retention period.
      </p>
      <Field id="source-approval" label="Source approval reference">
        <Input
          id="source-approval"
          required
          minLength={5}
          value={value.approval}
          onChange={(e) => setValue({ ...value, approval: e.target.value })}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="source-rate-date" label="Prices checked">
          <Input
            id="source-rate-date"
            type="date"
            required
            value={value.rateDate}
            onChange={(e) => setValue({ ...value, rateDate: e.target.value })}
          />
        </Field>
        <Field id="source-retention" label="Retention days">
          <Input
            id="source-retention"
            type="number"
            min={1}
            max={365}
            required
            value={value.retentionDays}
            onChange={(e) => setValue({ ...value, retentionDays: Number(e.target.value) })}
          />
        </Field>
      </div>
      <label className="flex items-center justify-between gap-3 text-sm">
        Approve Google Maps business searches
        <Switch checked={value.maps} onCheckedChange={(maps) => setValue({ ...value, maps })} />
      </label>
      {(["crafter", "b2bsearch"] as const).map((provider) => (
        <div key={provider} className="space-y-2">
          <label className="flex items-center justify-between gap-3 text-sm">
            {provider === "crafter" ? "Approve Leads Finder" : "Approve B2B Leads"}
            <Switch
              checked={selected.includes(provider)}
              onCheckedChange={(checked) =>
                setValue({
                  ...value,
                  discoverySources: checked
                    ? [...selected, provider]
                    : selected.filter((item) => item !== provider),
                })
              }
            />
          </label>
          {selected.includes(provider) ? (
            <details className="rounded-input border border-border p-3">
              <summary className="cursor-pointer text-13 font-medium">Provider rates (USD)</summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {(
                  [
                    ["perThousand", "Per 1,000 results"],
                    ["mobilePerThousand", "Phone add-on per 1,000"],
                    ["start", "Run start fee"],
                    ["minimum", "Minimum charge"],
                  ] as const
                ).map(([key, label]) => (
                  <Field key={key} id={provider + "-" + key} label={label}>
                    <Input
                      id={provider + "-" + key}
                      type="number"
                      min={key === "minimum" ? 0.01 : 0}
                      step="any"
                      value={rates[provider][key]}
                      onChange={(event) =>
                        setRates({
                          ...rates,
                          [provider]: { ...rates[provider], [key]: Number(event.target.value) },
                        })
                      }
                    />
                  </Field>
                ))}
              </div>
            </details>
          ) : null}
        </div>
      ))}
      <label className="flex items-center justify-between gap-3 text-sm">
        Allow approved sourced prospects to be called
        <Switch
          checked={value.allowCalls ?? false}
          onCheckedChange={(allowCalls) => setValue({ ...value, allowCalls })}
        />
      </label>
      <Button type="submit" disabled={busy}>
        Save source approval
      </Button>
    </form>
  );
}

function Capabilities({ c, admin }: { c: SourcingCapabilities; admin: boolean }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  async function toggle(key: "manual" | "enrichment" | "autoAssign" | "refill") {
    setBusy(true);
    try {
      await api("/api/sourcing/v2/rollout", {
        method: "PUT",
        body:
          key === "manual"
            ? {
                ...c.rollout,
                discovery: !(c.rollout.discovery && c.rollout.manualAssignment),
                manualAssignment: !(c.rollout.discovery && c.rollout.manualAssignment),
              }
            : { ...c.rollout, [key]: !c.rollout[key] },
      });
      await Promise.all([
        client.invalidateQueries({ queryKey: sourcingKeys.settings }),
        client.invalidateQueries({ queryKey: ["sourcing"] }),
      ]);
      toast.success("Search permissions saved");
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  }
  const sources: { name: string; status: SourceStatus; note?: string }[] = [
    { name: "Local business search (Maps)", status: c.sources.maps },
    { name: "Leads Finder", status: c.sources.crafter },
    { name: "B2B Leads", status: c.sources.b2bsearch },
    {
      name: "Company directory (size and HQ filters)",
      status: c.sources.companyDirectory,
      note:
        c.sources.companyDirectory === "ready"
          ? "Authorized file staging only."
          : "Not available on this workspace.",
    },
  ];
  const usd = (micro: number) => `$${(micro / 1_000_000).toFixed(2)}`;
  return (
    <section
      aria-labelledby="cap-title"
      className="mb-5 max-w-4xl rounded-card border border-border bg-surface p-6"
    >
      <h2 id="cap-title" className="text-base font-semibold text-text">
        Sources and spending
      </h2>
      <ul className="mt-2 divide-y divide-border text-13">
        {sources.map((s) => (
          <li
            key={s.name}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 py-3"
          >
            <span className="font-medium text-text">{s.name}</span>
            <Badge tone={s.status === "ready" ? "success" : "neutral"}>
              {sourceLabels[s.status]}
            </Badge>
            {s.note ? <span className="col-start-1 text-text-muted">{s.note}</span> : null}
          </li>
        ))}
      </ul>
      <details className="my-3 rounded-input border border-border p-3">
        <summary className="cursor-pointer text-sm font-medium">
          Usage and automation budgets
        </summary>
        <dl className="my-4 grid gap-4 border-y border-border py-4 text-sm sm:grid-cols-2">
          {[
            ["Monthly automation budget", usd(c.spending.monthlyBudgetUsd * 1_000_000)],
            ["Automatic run cap", usd(c.spending.runCapUsd * 1_000_000)],
            ["Used or reserved this month", usd(c.spending.spentThisMonthMicroUsd)],
            [
              "Apify monthly limit",
              c.spending.providerLimitUsd == null
                ? "Unknown"
                : usd(c.spending.providerLimitUsd * 1_000_000),
            ],
            [
              "Apify usage",
              c.spending.providerUsedUsd == null
                ? "Unknown"
                : usd(c.spending.providerUsedUsd * 1_000_000),
            ],
            ["Reserved for pending searches", usd(c.spending.pendingMicroUsd)],
            [
              "Available for automation",
              c.spending.availableMicroUsd == null ? "Unknown" : usd(c.spending.availableMicroUsd),
            ],
          ].map(([label, value]) => (
            <div key={label}>
              <dt className="text-text-muted">{label}</dt>
              <dd className="font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        {c.spending.availableMicroUsd === 0 ? (
          <InlineAlert tone="info" className="mb-4">
            The automatic search budget has been reached.{" "}
            {c.spending.providerLimitUsd != null &&
            c.spending.providerLimitUsd <= c.spending.monthlyBudgetUsd
              ? "Check the monthly usage limit in Apify."
              : "Check the Leadbase monthly budget below."}{" "}
            Pending search reservations also count toward the limit.
          </InlineAlert>
        ) : null}
        <div className="mb-5">
          <BudgetMeter
            label="Monthly sourcing spend"
            spent={c.spending.spentThisMonthMicroUsd}
            cap={c.spending.monthlyBudgetUsd * 1_000_000}
          />
        </div>
      </details>
      <section className="my-3 text-sm" aria-labelledby="search-permissions">
        <h3 id="search-permissions" className="font-medium">
          Search and assignment permissions
        </h3>
        {admin ? (
          <FreshSessionFields>
            <div className="mt-3 grid gap-3">
              <label className="flex items-center justify-between gap-3">
                Enable lead search and assignment
                <Switch
                  aria-label="Enable lead search and assignment"
                  checked={!!c.rollout.discovery && !!c.rollout.manualAssignment}
                  disabled={busy}
                  onCheckedChange={() => void toggle("manual")}
                />
              </label>
              <p className="text-13 text-text-muted">
                Manual searches show a maximum charge before starting. Apify applies its account
                limits.
              </p>
              {c.rollout.manualAssignment && !c.addToProspects ? (
                <p className="text-text-muted">
                  Save a search source approval to add results to Prospects.
                </p>
              ) : null}
              <details>
                <summary className="cursor-pointer font-medium">
                  Contact lookup and automation
                </summary>
                <div className="mt-3 grid gap-3">
                  {(
                    [
                      ["enrichment", "Enable named contact lookup"],
                      ["refill", "Allow scheduled searches and refill"],
                      ["autoAssign", "Assign prospects automatically"],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="flex items-center justify-between gap-3">
                      {label}
                      <Switch
                        aria-label={label}
                        checked={!!c.rollout[key]}
                        disabled={busy}
                        onCheckedChange={() => void toggle(key)}
                      />
                    </label>
                  ))}
                </div>
              </details>
            </div>
          </FreshSessionFields>
        ) : (
          <p className="mt-2 text-text-muted">
            Lead search is {c.rollout.discovery ? "on" : "off"}. Adding results to Prospects is{" "}
            {c.addToProspects ? "on" : "off"}.
          </p>
        )}
      </section>
      {admin ? (
        <details className="my-4 rounded-lg border border-border p-4">
          <summary className="cursor-pointer font-medium text-sm">Search source approval</summary>
          <FreshSessionFields>
            <SourceApprovalForm
              key={JSON.stringify([c.sourceApproval, c.sourceRates])}
              initial={c.sourceApproval}
              initialRates={c.sourceRates}
            />
          </FreshSessionFields>
        </details>
      ) : null}
      {c.canManage ? <PolicyEditor /> : null}
    </section>
  );
}

function WorkClock() {
  const clock = useUnifiedClock();
  const permissions = useMe().data?.permissions;
  if (clock.isPending || clock.isError || !clock.data) return null;
  const c = clock.data;
  const callStart = c.window.start > c.shift.start ? c.window.start : c.shift.start;
  const callEnd = c.window.end < c.shift.end ? c.window.end : c.shift.end;
  const state = c.open
    ? "Get more open"
    : c.holiday
      ? "Holiday"
      : !c.workingDay
        ? "Non-working day"
        : "Get more closed";
  const canHours = permissions && can(permissions, "users.manage");
  const canCompliance = permissions && can(permissions, "compliance.manage");
  return (
    <section
      aria-labelledby="lg-clock"
      className="mb-5 max-w-4xl rounded-card border border-border bg-surface p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="lg-clock" className="flex items-center gap-2.5 text-base font-semibold text-text">
          <CalendarClock aria-hidden className="size-5 text-primary" /> Work clock
        </h2>
        <Badge tone={c.open ? "success" : "neutral"}>{state}</Badge>
      </div>
      <dl className="mt-5 grid gap-4 sm:grid-cols-2">
        <div className="min-w-0">
          <dt className="text-sm text-text-muted">Staff shift (IST)</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums">
            {c.shift.start}–{c.shift.end}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-sm text-text-muted">Prospect calling hours (IST)</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums">
            {callStart < callEnd ? `${callStart} to ${callEnd}` : "None scheduled"}
          </dd>
        </div>
      </dl>
      <div className="mt-5 border-t border-border pt-4">
        <p className="text-sm leading-6 text-text-muted">
          Managers can prepare assignments anytime. Get more follows the staff shift.
        </p>
        {canHours || canCompliance ? (
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-primary">
            {canHours ? (
              <Link href="/settings/hours/" className="hover:underline">
                Business hours
              </Link>
            ) : null}
            {canCompliance ? (
              <Link href="/settings/compliance/" className="hover:underline">
                Calling restrictions
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

export function SourcingSettingsView() {
  const url = useUrlState();
  const settings = useSourcingSettings();
  const me = useMe().data;
  const canSettings = me ? can(me.permissions, "sourcing.settings") : false;
  const [selected, setSelected] = useState<SettingsSection | null>(null);
  // Grouped as §7 asks: Business lines, Team & capacity, Automation, Sources & spending, Calling.
  const sections: [SettingsSection, string][] = [
    ...(canSettings ? ([["lines", "Business lines"]] as [SettingsSection, string][]) : []),
    ["agents", "Team & capacity"],
    ...(canSettings
      ? ([
          ["distribution", "Automation"],
          ["sources", "Sources & spending"],
          ["calling", "Calling"],
        ] as [SettingsSection, string][])
      : []),
  ];
  const sectionIcons = {
    lines: Layers3,
    agents: Network,
    distribution: Workflow,
    sources: Wallet,
    calling: PhoneForwarded,
  };
  const requestedSection = url.get("section") as SettingsSection;
  const section =
    selected ?? (sections.some(([key]) => key === requestedSection) ? requestedSection : "agents");
  return (
    <>
      <PageHeader
        title="Lead Generation"
        description="Manage lead sources, assignment and calling."
      />
      {section === "agents" || section === "calling" || section === "distribution" ? (
        <WorkClock />
      ) : null}
      <nav
        aria-label="Lead Generation settings"
        className="mb-5 flex max-w-4xl flex-wrap gap-1 border-b border-border"
      >
        {sections.map(([key, label]) => {
          const Icon = sectionIcons[key];
          return (
            <button
              key={key}
              type="button"
              aria-current={section === key ? "true" : undefined}
              onClick={() => {
                setSelected(key);
                url.set({ section: key });
              }}
              className={
                section === key
                  ? "inline-flex min-h-11 items-center gap-2 border-b-2 border-primary px-3 text-sm font-semibold text-primary transition-colors"
                  : "inline-flex min-h-11 items-center gap-2 rounded-t-input border-b-2 border-transparent px-3 text-sm font-medium text-text-muted transition-colors hover:bg-subtle hover:text-text"
              }
            >
              <Icon aria-hidden strokeWidth={1.8} className="size-4 shrink-0" />
              {label}
            </button>
          );
        })}
      </nav>
      {settings.isPending ? (
        <ListSkeleton label="Loading lead sourcing settings" />
      ) : settings.isError ? (
        <ListError error={settings.error} onRetry={() => void settings.refetch()} />
      ) : (
        <>
          {section === "sources" ? (
            <>
              {!settings.data.apify ? (
                <InlineAlert className="mb-4 max-w-4xl">
                  Apify is disconnected. Connect it to run Maps searches.
                </InlineAlert>
              ) : null}
              {settings.data.capabilities ? (
                <Capabilities
                  c={settings.data.capabilities}
                  admin={canSettings && me?.user.role.name === "Admin"}
                />
              ) : null}
            </>
          ) : null}
          {canSettings ? (
            <>
              <FreshSessionNotice />
              <FreshSessionFields>
                <SettingsForm
                  initial={settings.data.sourcing}
                  section={section}
                  onSectionChange={setSelected}
                  isAdmin={me?.user.role.name === "Admin"}
                  automaticCalling={settings.data.automaticCalling}
                />
              </FreshSessionFields>
            </>
          ) : null}
        </>
      )}
      {section === "agents" ? (
        <Agents automaticCalling={settings.data?.automaticCalling ?? false} />
      ) : null}
      {section === "lines" && canSettings ? <Lines /> : null}
    </>
  );
}
