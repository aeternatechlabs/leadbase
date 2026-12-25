"use client";
import { Languages, PolicyEditor } from "../../sourcing/b2b";
import { advancedSourcingEnabled } from "@/lib/sourcing-mode";
import Link from "next/link";

import {
  callModeLabels,
  callModes,
  can,
  defaults,
  languageLabels,
  states,
  type Language,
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
  Plus,
  Trash2,
  Users,
  Wallet,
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
type SettingsSection = "sources" | "agents" | "lines";

const spendingKeys: NumKey[] = ["pricePer1000Usd", "filterPricePer1000Usd"];

type TimeKey = "distributionTime" | "searchTime";

const numbers: {
  key: NumKey;
  /** A label, or one that names the current value */
  label: string | ((n: number) => string);
  /** A hint, or one that uses the other settings */
  hint?: string | ((s: SourcingSettings) => string);
  step?: string;
  min: number;
}[] = [
  // The daily allowance and holding capacity are set on teams and employee profiles
  // (OUTREACH-BLUEPRINT §3.2, §3.4).
  {
    key: "refillDays",
    label: "Refill stock (days)",
    hint: "Target unassigned stock.",
    min: 1,
  },
  {
    key: "areaCooldownDays",
    label: "Search area cooldown (days)",
    min: 1,
  },
  // Ages count working days from Settings → Hours (owner decision, 11 Dec 2026).
  {
    key: "recycleDays",
    label: "Recycle after (working days)",
    hint: "Untouched, with no open next step.",
    min: 1,
  },
  { key: "unansweredBeforeClose", label: "Unanswered call limit", min: 1 },
  {
    key: "attentionAgeDays",
    label: "Flag untouched after (working days)",
    hint: "Shown in Needs attention. Days off and holidays don't count.",
    min: 1,
  },
  { key: "defaultMaxPlaces", label: "Default places per search", min: 1 },
  { key: "pricePer1000Usd", label: "Price per 1,000 places (USD)", step: "0.01", min: 0 },
  {
    key: "filterPricePer1000Usd",
    label: "Filter add-on per 1,000 (USD)",
    hint: "Per filter applied.",
    step: "0.01",
    min: 0,
  },
  {
    key: "runCapUsd",
    label: "Automatic search cap (USD)",
    hint: "Manual searches use quoted costs.",
    step: "0.01",
    min: 0.5,
  },
  { key: "monthlyBudgetUsd", label: "Monthly automation budget (USD)", step: "0.01", min: 0 },
];
const times: { key: TimeKey; label: string }[] = [
  { key: "distributionTime", label: "Distribution time (IST)" },
  { key: "searchTime", label: "Refill time (IST)" },
];

/** Shown wherever Automatic is greyed out (§11.5 step 11). */
const LOCKED = teamCallBlockLabels.automatic_unavailable;

/** The languages the profile form suggests states for (OUTREACH-BLUEPRINT §3.4). */
const mapLanguages: Language[] = ["kn", "te", "ta", "hi", "en"];

/**
 * Language suggestions (§3.4): picking a language on an employee's profile fills in these states
 * as suggestions. Language is never a matching filter and never stored as a customer's language.
 */
function LanguageMap({
  value,
  onChange,
}: {
  value: Record<string, string[]>;
  onChange: (next: Record<string, string[]>) => void;
}) {
  const stateEntries = Object.entries(states);
  return (
    <div className="grid gap-2 border-t border-border pt-4">
      <p className="text-sm font-medium text-text">Language suggestions</p>
      <p className="text-13 text-text-muted">
        States suggested when a manager picks an employee&apos;s language. Never used for matching.
      </p>
      <div className="grid gap-1">
        {mapLanguages.map((lang) => {
          const picked = value[lang] ?? [];
          return (
            <details key={lang} className="rounded-input border border-border px-3 py-2">
              <summary className="flex min-h-10 cursor-pointer items-center justify-between gap-3 text-sm">
                <span className="font-medium text-text">{languageLabels[lang]}</span>
                <span className="text-13 text-text-muted">
                  {picked.length
                    ? picked.map((c) => states[c as keyof typeof states] ?? c).join(", ")
                    : "No suggestion"}
                </span>
              </summary>
              <div
                className="mt-2 flex flex-wrap gap-1.5"
                role="group"
                aria-label={`States suggested for ${languageLabels[lang]}`}
              >
                {stateEntries.map(([code, name]) => (
                  <ChipToggle
                    key={code}
                    on={picked.includes(code)}
                    onClick={() =>
                      onChange({
                        ...value,
                        [lang]: picked.includes(code)
                          ? picked.filter((x) => x !== code)
                          : [...picked, code],
                      })
                    }
                  >
                    {name}
                  </ChipToggle>
                ))}
              </div>
            </details>
          );
        })}
      </div>
    </div>
  );
}

function SettingsForm({
  initial,
  section,
  onSectionChange,
  automaticCalling,
  capabilities,
  canChangeAutomation,
}: {
  initial: SourcingSettings;
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  automaticCalling: boolean;
  capabilities?: SourcingCapabilities;
  canChangeAutomation: boolean;
}) {
  const qc = useQueryClient();
  const lines = useBusinessLines().data?.lines ?? [];
  const [s, setS] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  const [pending, setPending] = useState(false);

  const dirty = JSON.stringify(s) !== JSON.stringify(saved);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      const next = s;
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
            spendingKeys.includes(number.key) ||
              [
                "runCapUsd",
                "monthlyBudgetUsd",
                "defaultMaxPlaces",
                "refillDays",
                "areaCooldownDays",
              ].includes(number.key)
              ? "sources"
              : "agents",
          );
        else if (times.some((t) => t.key === field))
          onSectionChange(field === "searchTime" ? "sources" : "agents");
      }
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  function numericFields(keys: NumKey[]) {
    return keys.map((key) => {
      const n = numbers.find((item) => item.key === key);
      if (!n) return null;
      const hint = typeof n.hint === "function" ? n.hint(s) : n.hint;
      return (
        <Field
          key={key}
          id={`ss-${key}`}
          label={typeof n.label === "function" ? n.label(s[key]) : n.label}
          hint={hint}
          error={errors[key]?.[0]}
        >
          <Input
            id={`ss-${key}`}
            type="number"
            min={n.min}
            step={n.step ?? "1"}
            value={s[key]}
            onChange={(e) => setS({ ...s, [key]: Number(e.target.value) })}
            aria-describedby={
              errors[key]?.[0] ? `ss-${key}-error` : hint ? `ss-${key}-hint` : undefined
            }
            className="w-full max-w-44"
          />
        </Field>
      );
    });
  }

  function timeField(key: TimeKey) {
    const t = times.find((item) => item.key === key)!;
    return (
      <Field id={`ss-${key}`} label={t.label} error={errors[key]?.[0]}>
        <Input
          id={`ss-${key}`}
          type="time"
          value={s[key]}
          onChange={(e) => setS({ ...s, [key]: e.target.value })}
          className="w-full max-w-44"
        />
      </Field>
    );
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="max-w-4xl space-y-5">
      {section === "lines" ? (
        <FieldsetCard id="default-line" title="Default business line">
          <Field
            id="ss-line"
            label="Business line"
            hint="Used for new searches and agents without an assigned line."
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
      {section === "agents" ? (
        <>
          <FieldsetCard title="Assignment & follow-up rules">
            <p className="text-13 text-text-muted">
              Daily allowance and holding capacity are set per team in Settings → Teams and per
              employee in Lead sourcing → Employees.
            </p>
            <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
              {numericFields(["recycleDays", "unansweredBeforeClose"])}
            </div>
            <LanguageMap
              value={s.languageStates}
              onChange={(languageStates) => setS({ ...s, languageStates })}
            />
            <div className="grid items-start gap-4 border-t border-border pt-4 sm:grid-cols-2">
              {capabilities && canChangeAutomation ? (
                <AssignmentAutomation c={capabilities} />
              ) : null}
              {timeField("distributionTime")}
            </div>
          </FieldsetCard>
          <FieldsetCard title="Calling">
            <div className="max-w-md">
              <Field
                id="ss-mode"
                label="Default call mode"
                hint={
                  !automaticCalling ? "Connect a calling provider to use Automatic." : undefined
                }
                error={errors.defaultCallMode?.[0]}
              >
                <Select
                  value={s.defaultCallMode}
                  onValueChange={(v) => setS({ ...s, defaultCallMode: v as CallMode })}
                >
                  <SelectTrigger id="ss-mode" className="w-full max-w-56">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {callModes.map((m) => (
                      <SelectItem
                        key={m}
                        value={m}
                        disabled={m === "automatic" && !automaticCalling}
                      >
                        {m === "manual" ? "Manual (own phone)" : "Automatic (dialer)"}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Link
              href="/settings/compliance/"
              className="text-13 font-medium text-primary hover:underline"
            >
              Calling permissions
            </Link>
            <details className="border-t border-border pt-3">
              <summary className="cursor-pointer py-1 text-sm font-medium text-text">
                Automatic calling setup
              </summary>
              <label className="flex min-h-12 items-start justify-between gap-4">
                <span>
                  <span className="block text-sm font-medium text-text">Fallback to manual</span>
                  <span className="mt-1 block text-13 text-text-muted">
                    Use the agent&apos;s phone if the dialer fails.
                  </span>
                </span>
                <Switch
                  checked={s.manualFallback}
                  aria-label="Allow manual calls when automatic calling is unavailable"
                  onCheckedChange={(v) => setS({ ...s, manualFallback: v === true })}
                />
              </label>
              <p className="mt-3 text-13 text-text-muted">
                Calling numbers, including 140-series numbers, are set in{" "}
                <Link href="/settings/calls/" className="font-medium text-primary hover:underline">
                  Settings → Calls → Numbers
                </Link>
                .
              </p>
            </details>
          </FieldsetCard>
        </>
      ) : null}
      {section === "sources" ? (
        <>
          <FieldsetCard title="Manual search">
            {numericFields(["defaultMaxPlaces"])}
            <p className="text-13 text-text-muted">
              Each search shows its estimated charge before you start.
            </p>
            {advancedSourcingEnabled ? (
              <details
                className="border-t border-border pt-3"
                open={
                  errors.refillDays ||
                  errors.areaCooldownDays ||
                  errors.searchTime ||
                  errors.monthlyBudgetUsd ||
                  errors.runCapUsd
                    ? true
                    : undefined
                }
              >
                <summary className="cursor-pointer py-1 text-sm font-medium text-text">
                  Automatic search & budget
                </summary>
                <div className="mt-4 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {numericFields([
                    "monthlyBudgetUsd",
                    "runCapUsd",
                    "refillDays",
                    "areaCooldownDays",
                  ])}
                  {timeField("searchTime")}
                </div>
              </details>
            ) : null}
            <details
              className="border-t border-border pt-3"
              open={errors.pricePer1000Usd || errors.filterPricePer1000Usd ? true : undefined}
            >
              <summary className="cursor-pointer py-1 text-sm font-medium text-text">
                Google Maps pricing
              </summary>
              <div className="mt-4 grid gap-5 sm:grid-cols-2">{numericFields(spendingKeys)}</div>
            </details>
          </FieldsetCard>
        </>
      ) : null}
      {dirty ? (
        <div className="sticky bottom-0 z-10 flex flex-wrap items-center justify-end gap-3 rounded-card border border-border bg-surface px-4 py-3 shadow-xs">
          <p className="mr-auto text-13 text-text-muted">Unsaved changes</p>
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() => {
              setS(saved);
              setErrors({});
            }}
          >
            Discard
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
            Save changes
          </Button>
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
        {a.sourcingPaused ? (
          <Badge tone="warning">Paused</Badge>
        ) : (
          <Badge tone={a.onDuty ? "success" : "neutral"}>{a.onDuty ? "On duty" : "Off duty"}</Badge>
        )}
        {!a.mobileE164 && a.effectiveCallMode === "automatic" ? (
          <Badge tone="warning">Mobile needed</Badge>
        ) : null}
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
              {advancedSourcingEnabled ? (
                <Languages
                  value={a.workingLanguages ?? []}
                  on={(workingLanguages) =>
                    void update({ workingLanguages }, "Working languages saved")
                  }
                />
              ) : null}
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
                <Label htmlFor={`ao-${a.id}`}>Daily limit override</Label>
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
                    ? "Set by your manager."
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
    <section aria-labelledby="agents-title" className="mt-6 max-w-4xl">
      <h2 id="agents-title" className="mb-1 text-base font-semibold text-text">
        Agents
      </h2>
      <p className="mb-3 text-13 text-text-muted">
        Manage business lines, availability and call mode.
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
        label="Website filter"
        hint="Applies to search and automatic assignment."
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
        hint="One reason per line."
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

type IndustryDraft = { id: string; name: string; keywords: string; categories: string };

const splitList = (text: string) => [
  ...new Set(
    text
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
  ),
];

/**
 * A line's catalogue (OUTREACH-BLUEPRINT §3.3): industries with search keywords and optional
 * Google categories, and the products and services the line sells. Employee targeting picks from
 * these industries.
 */
function CatalogueEditor({ line, onDone }: { line: BusinessLine; onDone: () => void }) {
  const qc = useQueryClient();
  const [industries, setIndustries] = useState<IndustryDraft[]>(
    line.industries.map((i) => ({
      id: i.id,
      name: i.name,
      keywords: i.keywords.join(", "),
      categories: i.categories.join(", "),
    })),
  );
  const [products, setProducts] = useState(line.products.join("\n"));
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const prefix = `cat-${line.id}`;

  function update(i: number, patch: Partial<IndustryDraft>) {
    setIndustries(industries.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    const rows = industries.map((x) => ({
      id: x.id,
      name: x.name.trim(),
      keywords: splitList(x.keywords),
      categories: splitList(x.categories),
    }));
    const bad = rows.findIndex((x) => !x.name || !x.keywords.length);
    if (bad >= 0) {
      setError(`Industry ${String(bad + 1)} needs a name and at least one keyword.`);
      return;
    }
    setPending(true);
    try {
      await sourcingApi.updateCatalogue({
        id: line.id,
        industries: rows,
        products: [
          ...new Set(
            products
              .split("\n")
              .map((p) => p.trim())
              .filter(Boolean),
          ),
        ],
      });
      await qc.invalidateQueries({ queryKey: ["business-lines"] });
      toast.success(`${line.name} catalogue saved`);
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
    <form onSubmit={(e) => void save(e)} noValidate className="flex flex-col gap-4 px-4 py-3">
      <div>
        <p className="font-medium text-text">{line.name} catalogue</p>
        <p className="text-13 text-text-muted">
          Industries employees are targeted by. Keywords are what each search looks for.
        </p>
      </div>
      {error ? <InlineAlert>{error}</InlineAlert> : null}
      {industries.length ? (
        <ol className="flex flex-col gap-3">
          {industries.map((x, i) => (
            <li
              key={x.id}
              className="grid gap-3 rounded-input border border-border p-3 sm:grid-cols-[1fr_1.4fr_1.4fr_auto] sm:items-end"
            >
              <Field id={`${prefix}-n-${x.id}`} label="Industry">
                <Input
                  id={`${prefix}-n-${x.id}`}
                  value={x.name}
                  onChange={(e) => update(i, { name: e.target.value })}
                />
              </Field>
              <Field id={`${prefix}-k-${x.id}`} label="Search keywords" hint="Comma separated">
                <Input
                  id={`${prefix}-k-${x.id}`}
                  value={x.keywords}
                  onChange={(e) => update(i, { keywords: e.target.value })}
                  aria-describedby={`${prefix}-k-${x.id}-hint`}
                />
              </Field>
              <Field
                id={`${prefix}-c-${x.id}`}
                label="Google categories"
                optional
                hint="Comma separated"
              >
                <Input
                  id={`${prefix}-c-${x.id}`}
                  value={x.categories}
                  onChange={(e) => update(i, { categories: e.target.value })}
                  aria-describedby={`${prefix}-c-${x.id}-hint`}
                />
              </Field>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove industry ${x.name || String(i + 1)}`}
                onClick={() => setIndustries(industries.filter((_, j) => j !== i))}
                className="text-text-muted hover:bg-danger-tint hover:text-danger"
              >
                <Trash2 aria-hidden />
              </Button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-13 text-text-muted">
          No industries yet. Employees in this line receive prospects from all industries.
        </p>
      )}
      <div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() =>
            setIndustries([
              ...industries,
              {
                id: `ind_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
                name: "",
                keywords: "",
                categories: "",
              },
            ])
          }
        >
          <Plus aria-hidden />
          Add industry
        </Button>
      </div>
      <Field id={`${prefix}-products`} label="Products and services" hint="One per line.">
        <textarea
          id={`${prefix}-products`}
          value={products}
          onChange={(e) => setProducts(e.target.value)}
          rows={4}
          aria-describedby={`${prefix}-products-hint`}
          className="w-full max-w-md rounded-input border border-border-control bg-surface px-3 py-2 text-sm text-text"
        />
      </Field>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
          Save catalogue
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
          Business lines
        </h2>
        <Button variant="secondary" size="sm" onClick={() => setEditing("new")}>
          <Plus aria-hidden />
          Add line
        </Button>
      </div>
      <p className="mb-3 text-13 text-text-muted">Manage pipeline stages and prospect rules.</p>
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
            ) : editing === `catalogue:${l.id}` ? (
              <li key={l.id}>
                <CatalogueEditor line={l} onDone={() => setEditing(null)} />
              </li>
            ) : (
              <li
                key={l.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-2 px-5 py-4"
              >
                <div className="min-w-0 space-y-2">
                  <span className="block font-medium text-text">{l.name}</span>
                  <span className="block break-words text-13 text-text-muted">
                    {l.stages.map((s) => s.label).join(" → ")}
                  </span>
                  <span className="flex flex-wrap gap-1.5">
                    {l.websiteRule !== "any" ? (
                      <Badge>{websiteRuleLabels[l.websiteRule]}</Badge>
                    ) : null}
                    <Badge>
                      {l.industries.length}{" "}
                      {l.industries.length === 1 ? "industry" : "industries"}
                    </Badge>
                    {l.products.length ? (
                      <Badge>
                        {l.products.length} {l.products.length === 1 ? "product" : "products"}
                      </Badge>
                    ) : null}
                  </span>
                </div>
                <div className="ml-auto flex gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Edit ${l.name} catalogue`}
                    onClick={() => setEditing(`catalogue:${l.id}`)}
                  >
                    Catalogue
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Edit ${l.name}`}
                    onClick={() => setEditing(l.id)}
                  >
                    Edit
                  </Button>
                </div>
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
        body: advancedSourcingEnabled
          ? { ...value, discoverySources: selected, rates }
          : {
              approval: value.approval,
              rateDate: value.rateDate,
              retentionDays: value.retentionDays,
              maps: value.maps,
            },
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
      <Field id="source-approval" label="Approval reference">
        <Input
          id="source-approval"
          required
          minLength={5}
          value={value.approval}
          onChange={(e) => setValue({ ...value, approval: e.target.value })}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="source-rate-date" label="Pricing checked on">
          <Input
            id="source-rate-date"
            type="date"
            required
            value={value.rateDate}
            onChange={(e) => setValue({ ...value, rateDate: e.target.value })}
          />
        </Field>
        <Field id="source-retention" label="Retention (days)">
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
        Google Maps approved
        <Switch checked={value.maps} onCheckedChange={(maps) => setValue({ ...value, maps })} />
      </label>
      {advancedSourcingEnabled &&
        (["crafter", "b2bsearch"] as const).map((provider) => (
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
                <summary className="cursor-pointer text-13 font-medium">
                  Provider rates (USD)
                </summary>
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
      {advancedSourcingEnabled ? (
        <label className="flex items-center justify-between gap-3 text-sm">
          Allow approved sourced prospects to be called
          <Switch
            checked={value.allowCalls ?? false}
            onCheckedChange={(allowCalls) => setValue({ ...value, allowCalls })}
          />
        </label>
      ) : null}
      <Button type="submit" disabled={busy}>
        Save approval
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
  const sources: { name: string; status: SourceStatus }[] = [
    { name: "Google Maps · local businesses", status: c.sources.maps },
    ...(advancedSourcingEnabled
      ? [
          { name: "Leads Finder · company contacts", status: c.sources.crafter },
          { name: "B2B Leads · phone contacts", status: c.sources.b2bsearch },
        ]
      : []),
  ];
  const usd = (value: number | null) => (value == null ? "Unavailable" : "$" + value.toFixed(2));
  const spending = c.spending;
  return (
    <section
      aria-labelledby="cap-title"
      className="mb-5 max-w-4xl rounded-card border border-border bg-surface"
    >
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
        <h2 id="cap-title" className="text-base font-semibold text-text">
          Google Maps
        </h2>
        <Badge tone={c.sources.maps === "ready" ? "success" : "neutral"}>
          {sourceLabels[c.sources.maps]}
        </Badge>
      </div>
      <div className="space-y-4 p-5">
        {advancedSourcingEnabled ? (
          <ul className="divide-y divide-border text-13">
            {sources.slice(1).map((source) => (
              <li key={source.name} className="flex justify-between gap-3 py-2">
                {source.name}
                <Badge>{sourceLabels[source.status]}</Badge>
              </li>
            ))}
          </ul>
        ) : null}
        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-13 text-text-muted">Apify monthly usage</dt>
            <dd className="mt-1 font-semibold tabular-nums text-text">
              {usd(spending.providerUsedUsd)}
              {spending.providerLimitUsd != null ? " / " + usd(spending.providerLimitUsd) : ""}
            </dd>
          </div>
          {spending.pendingMicroUsd > 0 ? (
            <div>
              <dt className="text-13 text-text-muted">Pending charges</dt>
              <dd className="mt-1 font-semibold tabular-nums text-text">
                {usd(spending.pendingMicroUsd / 1_000_000)}
              </dd>
            </div>
          ) : null}
        </dl>
        {spending.providerLimitUsd != null && spending.providerUsedUsd != null ? (
          <BudgetMeter
            label="Apify monthly usage"
            spent={spending.providerUsedUsd}
            cap={spending.providerLimitUsd}
          />
        ) : null}
        {advancedSourcingEnabled && spending.availableMicroUsd === 0 ? (
          <InlineAlert tone="info">
            Automation budget reached. Review your budget and Apify limit.
          </InlineAlert>
        ) : null}
        <div className="border-t border-border pt-3">
          {admin ? (
            <FreshSessionFields>
              <div className="divide-y divide-border">
                <label className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm font-medium">
                  Allow Google Maps searches
                  <Switch
                    aria-label="Enable lead search and assignment"
                    checked={!!c.rollout.discovery && !!c.rollout.manualAssignment}
                    disabled={busy}
                    onCheckedChange={() => void toggle("manual")}
                  />
                </label>
                <label className="flex min-h-11 items-center justify-between gap-3 py-2 text-sm font-medium">
                  Automatic refill
                  <Switch
                    aria-label="Automatic Google Maps refill"
                    checked={!!c.rollout.refill}
                    disabled={busy}
                    onCheckedChange={() => void toggle("refill")}
                  />
                </label>
              </div>
              {c.rollout.manualAssignment && !c.addToProspects ? (
                <p className="mt-2 text-13 text-text-muted">Complete source approval below.</p>
              ) : null}
            </FreshSessionFields>
          ) : (
            <p className="text-13 text-text-muted">
              Search {c.rollout.discovery ? "enabled" : "disabled"}.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

function MapsApproval({ c }: { c: SourcingCapabilities }) {
  const approved = !!c.sourceApproval?.maps;
  const [editing, setEditing] = useState(!approved);
  return (
    <section className="mt-5 max-w-4xl rounded-card border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-text">Source approval</h2>
            <Badge tone={approved ? "success" : "neutral"}>
              {approved ? "Approved" : "Needs approval"}
            </Badge>
          </div>
          {approved && c.sourceApproval ? (
            <p className="mt-1 text-13 text-text-muted">
              Listing retention: {c.sourceApproval.retentionDays} days
            </p>
          ) : null}
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          aria-expanded={editing}
          aria-controls="maps-approval-details"
          onClick={() => setEditing((value) => !value)}
        >
          {editing ? "Close" : "Edit approval"}
        </Button>
      </div>
      {editing ? (
        <div id="maps-approval-details" className="border-t border-border px-5 pb-5">
          <FreshSessionFields>
            <SourceApprovalForm
              key={JSON.stringify([c.sourceApproval, c.sourceRates])}
              initial={c.sourceApproval}
              initialRates={c.sourceRates}
            />
          </FreshSessionFields>
        </div>
      ) : null}
    </section>
  );
}

function AssignmentAutomation({ c }: { c: SourcingCapabilities }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  async function setAutomatic(enabled: boolean) {
    setBusy(true);
    try {
      await api("/api/sourcing/v2/rollout", {
        method: "PUT",
        body: { ...c.rollout, autoAssign: enabled },
      });
      await client.invalidateQueries({ queryKey: ["sourcing"] });
      toast.success("Assignment preference saved");
    } catch (error) {
      toastError(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <label className="flex items-start justify-between gap-3">
      <span>
        <span className="block text-sm font-medium text-text">Automatic assignment</span>
        <span className="mt-1 block text-13 text-text-muted">
          Distribute available prospects daily.
        </span>
      </span>
      <Switch
        checked={!!c.rollout.autoAssign}
        disabled={busy}
        aria-label="Automatic assignment"
        onCheckedChange={(value) => void setAutomatic(value)}
      />
    </label>
  );
}

function WorkClock() {
  const clock = useUnifiedClock();
  const permissions = useMe().data?.permissions;
  const c = clock.data;
  const canHours = permissions && can(permissions, "users.manage");
  const state = c?.open
    ? "Get more open"
    : c?.holiday
      ? "Holiday"
      : c && !c.workingDay
        ? "Day off"
        : "Get more closed";
  const callWindow = c?.prospectWindow;
  return (
    <section
      aria-labelledby="lg-clock"
      className="mb-5 max-w-4xl rounded-card border border-border bg-surface px-5 py-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="lg-clock" className="flex items-center gap-2 text-sm font-semibold text-text">
          <CalendarClock aria-hidden className="size-4 text-primary" /> Work clock
        </h2>
        <div className="flex flex-wrap items-center gap-3">
          {c ? <Badge tone={c.open ? "success" : "neutral"}>{state}</Badge> : null}
          {canHours ? (
            <Link
              href="/settings/hours/"
              className="text-13 font-medium text-primary hover:underline"
            >
              Edit hours
            </Link>
          ) : null}
        </div>
      </div>
      {c ? (
        <dl className="mt-3 grid grid-cols-2 gap-3">
          <div>
            <dt className="text-13 text-text-muted">Staff shift (IST)</dt>
            <dd className="mt-1 text-base font-semibold tabular-nums text-text">
              {c.shift.start}–{c.shift.end}
            </dd>
          </div>
          <div>
            <dt className="text-13 text-text-muted">Configured prospect calling hours (IST)</dt>
            <dd className="mt-1 text-base font-semibold tabular-nums text-text">
              {callWindow && callWindow.days.length && callWindow.start < callWindow.end
                ? callWindow.start + "–" + callWindow.end
                : "None scheduled"}
            </dd>
          </div>
        </dl>
      ) : clock.isError ? (
        <p className="mt-3 text-13 text-text-muted">
          Work clock unavailable.{" "}
          <button
            type="button"
            onClick={() => void clock.refetch()}
            className="font-medium text-primary hover:underline"
          >
            Retry
          </button>
        </p>
      ) : (
        <div
          className="mt-3 h-10 animate-pulse rounded-input bg-subtle"
          aria-label="Loading work clock"
        />
      )}
    </section>
  );
}

export function SourcingSettingsView() {
  const url = useUrlState();
  const settings = useSourcingSettings();
  const me = useMe().data;
  const canSettings = me ? can(me.permissions, "sourcing.settings") : false;
  const [selected, setSelected] = useState<SettingsSection | null>(null);
  // Group the controls around the work: lines, team and calling, and lead search.
  const sections: [SettingsSection, string][] = [
    ...(canSettings ? ([["lines", "Business lines"]] as [SettingsSection, string][]) : []),
    ["agents", "Team & calling"],
    ...(canSettings ? ([["sources", "Google Maps"]] as [SettingsSection, string][]) : []),
  ];
  const sectionIcons = {
    lines: Layers3,
    agents: Network,
    sources: Wallet,
  };
  const requested = url.get("section");
  const requestedSection: SettingsSection =
    requested === "lines" ? "lines" : requested === "sources" ? "sources" : "agents";
  const section =
    selected ?? (sections.some(([key]) => key === requestedSection) ? requestedSection : "agents");
  return (
    <>
      <PageHeader title="Lead sourcing settings" />
      <nav
        aria-label="Lead sourcing settings"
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
      {section === "agents" ? <WorkClock /> : null}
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
                  automaticCalling={settings.data.automaticCalling}
                  capabilities={settings.data.capabilities}
                  canChangeAutomation={me?.user.role.name === "Admin"}
                />
              </FreshSessionFields>
            </>
          ) : null}
          {section === "sources" &&
          canSettings &&
          me?.user.role.name === "Admin" &&
          settings.data.capabilities ? (
            <MapsApproval c={settings.data.capabilities} />
          ) : null}
          {advancedSourcingEnabled &&
          section === "sources" &&
          settings.data.capabilities?.canManage ? (
            <PolicyEditor />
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
