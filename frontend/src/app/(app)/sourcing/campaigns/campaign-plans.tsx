"use client";

import { useMe } from "@/lib/auth";

import {
  Badge,
  Button,
  EmptyState,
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
import { Megaphone, Play, Pause, Plus, Square } from "lucide-react";
import { useState, type FormEvent } from "react";
import { api, ApiError } from "@/lib/api";
import { toastError } from "@/lib/admin-api";
import {
  campaignPlanApi,
  useBusinessLines,
  useCampaignPlans,
  useSourcingTeams,
  type CampaignMode,
  type CampaignPlan,
  type CampaignPlanInput,
  type CampaignPreview,
} from "@/lib/sourcing-api";

// Unified campaign plans (§6): short wizard with explicit preview, explicit save and explicit
// activation. Nothing submits on preview, refresh, copy or edit.

const modeLabels: Record<CampaignMode, string> = {
  one_time: "One-time search",
  assisted: "Assisted",
  automatic: "Automatic",
};

const statusTone: Record<string, "success" | "info" | "neutral" | "warning"> = {
  active: "success",
  paused: "warning",
  completed: "info",
  draft: "neutral",
  archived: "neutral",
};

const usd = (micro: number | null | undefined) =>
  micro === null || micro === undefined ? "Not set" : `$${(micro / 1_000_000).toFixed(2)}`;

function toMicro(usdValue: string): number | null {
  if (!usdValue.trim()) return null;
  const n = Number(usdValue);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1_000_000);
}

type FormState = {
  id?: string;
  name: string;
  businessLineId: string;
  teamId: string;
  mode: CampaignMode;
  maxListingsPerBatch: string;
  maxPaidBatchesPerDay: string;
  dailyBudgetUsd: string;
  monthlyBudgetUsd: string;
  segmentsText: string;
  dailySlots: string;
  reserveDays: string;
  rateUsd: string;
  lineMonthlyCapUsd: string;
};

const emptyForm: FormState = {
  name: "",
  businessLineId: "",
  teamId: "",
  mode: "automatic",
  maxListingsPerBatch: "20",
  maxPaidBatchesPerDay: "1",
  dailyBudgetUsd: "",
  monthlyBudgetUsd: "",
  segmentsText: "",
  dailySlots: "",
  reserveDays: "2",
  rateUsd: "",
  lineMonthlyCapUsd: "",
};

function parseSegments(text: string) {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [industry, location, pincode] = line.split("|").map((p) => p.trim());
      return { industry: industry ?? "", location: location ?? "", pincode: pincode || undefined };
    })
    .filter((s) => s.industry && s.location);
}

function inputFrom(form: FormState): CampaignPlanInput {
  const segments = parseSegments(form.segmentsText);
  const dailySlots = form.dailySlots.trim() ? Number(form.dailySlots) : undefined;
  const reserveDays = form.reserveDays.trim() ? Number(form.reserveDays) : undefined;
  const rateMicroUsd = toMicro(form.rateUsd);
  const lineCap = toMicro(form.lineMonthlyCapUsd);
  return {
    ...(form.id ? { id: form.id } : {}),
    name: form.name.trim(),
    businessLineId: form.businessLineId,
    teamId: form.teamId || null,
    mode: form.mode,
    maxListingsPerBatch: Number(form.maxListingsPerBatch),
    maxPaidBatchesPerDay: Number(form.maxPaidBatchesPerDay),
    dailyBudgetMicroUsd: toMicro(form.dailyBudgetUsd),
    monthlyBudgetMicroUsd: toMicro(form.monthlyBudgetUsd),
    segments,
    schedule: {
      ...(dailySlots !== undefined ? { dailySlots } : {}),
      ...(reserveDays !== undefined ? { reserveDays } : {}),
      ...(rateMicroUsd !== null ? { rateMicroUsd } : {}),
      ...(lineCap !== null ? { lineMonthlyBudgetMicroUsd: lineCap } : {}),
    },
  };
}

function planToForm(plan: CampaignPlan): FormState {
  return {
    id: plan.id,
    name: plan.name,
    businessLineId: plan.businessLineId,
    teamId: plan.teamId ?? "",
    mode: plan.mode as CampaignMode,
    maxListingsPerBatch: String(plan.maxListingsPerBatch),
    maxPaidBatchesPerDay: String(plan.maxPaidBatchesPerDay),
    dailyBudgetUsd:
      plan.dailyBudgetMicroUsd === null ? "" : String(plan.dailyBudgetMicroUsd / 1_000_000),
    monthlyBudgetUsd:
      plan.monthlyBudgetMicroUsd === null ? "" : String(plan.monthlyBudgetMicroUsd / 1_000_000),
    segmentsText: plan.segments.map((s) => `${s.industry} | ${s.location}`).join("\n"),
    dailySlots: "",
    reserveDays: "2",
    rateUsd: "",
    lineMonthlyCapUsd: "",
  };
}

/** Explicit legacy cutover (§6): check overlap, then acknowledge pausing old schedules on a line. */
function CutoverPanel({ lines }: { lines: { id: string; name: string }[] }) {
  const [lineId, setLineId] = useState(lines[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [needsAck, setNeedsAck] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  if (!lines.length) return null;
  async function run(ack: boolean) {
    if (!lineId) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await campaignPlanApi.cutover(lineId, ack);
      setNeedsAck(false);
      setResult(
        res.legacyPaused.length
          ? `Paused ${String(res.legacyPaused.length)} legacy schedule(s) or refill(s). No plan was enabled automatically.`
          : "No legacy schedules or refill overlap this line. Nothing was changed and no plan was enabled automatically.",
      );
    } catch (err) {
      if (err instanceof ApiError && /overlap/i.test(err.message)) {
        setNeedsAck(true);
        setResult(err.message);
      } else {
        toastError(err);
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="rounded-card border border-border bg-surface p-4">
      <summary className="font-semibold text-text">Legacy schedule cutover</summary>
      <p className="mt-0.5 text-13 text-text-muted">
        Check a line for old scheduled searches or refill. After you acknowledge the overlap, they
        are paused so two buyers never share a line. Draft plans stay draft.
      </p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <div>
          <label htmlFor="cp-cutover-line" className="mb-1 block text-13 font-medium text-text">
            Business line
          </label>
          <Select
            value={lineId}
            onValueChange={(v) => {
              setLineId(v);
              setNeedsAck(false);
              setResult(null);
            }}
          >
            <SelectTrigger id="cp-cutover-line" className="w-52">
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
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => void run(false)}
        >
          Check overlap
        </Button>
        {needsAck ? (
          <Button type="button" size="sm" disabled={busy} onClick={() => void run(true)}>
            Pause legacy schedules and continue
          </Button>
        ) : null}
      </div>
      {result ? (
        <p role="status" className="mt-2 text-13 text-text">
          {result}
        </p>
      ) : null}
    </details>
  );
}

export function CampaignPlans() {
  const me = useMe().data;
  const qc = useQueryClient();
  const plans = useCampaignPlans();
  const lines = useBusinessLines().data?.lines ?? [];
  const teams = useSourcingTeams().data?.teams ?? [];
  const [statusFilter, setStatusFilter] = useState("all");
  const [form, setForm] = useState<FormState>(emptyForm);
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<CampaignPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const all = plans.data ?? [];
  const rows = statusFilter === "all" ? all : all.filter((p) => p.status === statusFilter);

  async function refresh() {
    await qc.invalidateQueries({ queryKey: ["sourcing", "campaign-plans"] });
  }

  async function runPreview() {
    setBusy(true);
    setMessage(null);
    try {
      const result = await campaignPlanApi.preview(inputFrom(form));
      setPreview(result);
    } catch (err) {
      setPreview(null);
      toastError(err);
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const plan = await campaignPlanApi.save(inputFrom(form));
      setForm((f) => ({ ...f, id: plan.id }));
      setStatusFilter("draft");
      setMessage(
        `Saved as draft, revision ${String(plan.revision)}. Review the preview and activate the schedule explicitly.`,
      );
      toast.success("Campaign plan saved");
      await refresh();
    } catch (err) {
      if (err instanceof ApiError || err instanceof Error) toastError(err);
    } finally {
      setBusy(false);
    }
  }

  async function activate(plan: CampaignPlan) {
    setBusy(true);
    try {
      await campaignPlanApi.activate(plan.id, plan.revision);
      setStatusFilter("active");
      toast.success(`${plan.name} is active`);
      await refresh();
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  }

  async function action(plan: CampaignPlan, kind: "pause" | "resume" | "stop") {
    setBusy(true);
    try {
      if (kind === "pause") await campaignPlanApi.pause(plan.id);
      else if (kind === "resume") await campaignPlanApi.resume(plan.id);
      else await campaignPlanApi.stop(plan.id);
      toast.success(
        kind === "pause"
          ? "Plan paused. Existing prospects and follow-ups continue."
          : kind === "resume"
            ? "Plan resumed"
            : "Future purchases stopped. Existing work is unchanged.",
      );
      await refresh();
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  }

  const statuses: [string, string][] = [
    ["all", "All"],
    ["draft", "Drafts"],
    ["active", "Active"],
    ["paused", "Paused"],
    ["completed", "Stopped"],
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-text">Campaign plans</h2>
          <p className="mt-0.5 text-13 text-text-muted">
            Preview demand and set spend limits before activating recurring searches.
          </p>
        </div>
        <Button
          type="button"
          onClick={() => {
            setOpen((o) => !o);
            setPreview(null);
            setMessage(null);
            if (open) setForm(emptyForm);
          }}
        >
          {open ? null : <Plus aria-hidden />}
          {open ? "Close form" : "New campaign plan"}
        </Button>
      </div>

      <div
        role="tablist"
        aria-label="Plan status"
        className="flex flex-wrap gap-1 border-b border-border"
      >
        {statuses.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={statusFilter === key}
            onClick={() => setStatusFilter(key)}
            className={
              statusFilter === key
                ? "-mb-px min-h-11 border-b-2 border-primary px-3 text-sm font-semibold text-primary"
                : "-mb-px min-h-11 border-b-2 border-transparent px-3 text-sm font-medium text-text-muted hover:text-text"
            }
          >
            {label}
          </button>
        ))}
      </div>

      {open ? (
        <form
          onSubmit={(e) => void saveDraft(e)}
          noValidate
          className="max-w-4xl space-y-4 rounded-card border border-border bg-surface p-5 shadow-xs"
        >
          <h3 className="text-base font-semibold text-text">
            {form.id ? "Edit campaign plan" : "New campaign plan"}
          </h3>
          <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
            <Field id="cp-name" label="Name">
              <Input
                id="cp-name"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                required
              />
            </Field>
            <Field id="cp-line" label="Business line">
              <Select
                value={form.businessLineId}
                onValueChange={(v) => setForm({ ...form, businessLineId: v })}
              >
                <SelectTrigger id="cp-line" className="w-full">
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
            </Field>
            <Field id="cp-team" label="Receiving team (optional)">
              <Select
                value={form.teamId || "any"}
                onValueChange={(v) => setForm({ ...form, teamId: v === "any" ? "" : v })}
              >
                <SelectTrigger id="cp-team" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="any">Whole line</SelectItem>
                  {teams.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field id="cp-mode" label="Mode">
              <Select
                value={form.mode}
                onValueChange={(v) => setForm({ ...form, mode: v as CampaignMode })}
              >
                <SelectTrigger id="cp-mode" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(Object.keys(modeLabels) as CampaignMode[]).map((m) => (
                    <SelectItem key={m} value={m}>
                      {modeLabels[m]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>
          <Field
            id="cp-pairs"
            label="Industry and location pairs"
            hint="One pair per line as Industry | Location, for example: Cafe | Bengaluru. Each pair is searched on rotation."
          >
            <textarea
              id="cp-pairs"
              value={form.segmentsText}
              onChange={(e) => setForm({ ...form, segmentsText: e.target.value })}
              rows={4}
              className="w-full rounded-input border border-border bg-surface px-3 py-2 text-sm text-text"
              placeholder={"Cafe | Bengaluru\nRestaurant | Mysuru"}
            />
          </Field>
          <p className="text-13 text-text-muted">
            Inherited rules: the line&apos;s website rule and business phone requirement stay as
            approved. Automatic plans need an approved price and the automation switch.
          </p>
          <div className="grid gap-x-6 gap-y-4 sm:grid-cols-3">
            <Field id="cp-listings" label="Max listings per batch (1–100)">
              <Input
                id="cp-listings"
                type="number"
                min={1}
                max={100}
                value={form.maxListingsPerBatch}
                onChange={(e) => setForm({ ...form, maxListingsPerBatch: e.target.value })}
              />
            </Field>
            <Field id="cp-batches" label="Max paid batches per day">
              <Input
                id="cp-batches"
                type="number"
                min={0}
                value={form.maxPaidBatchesPerDay}
                onChange={(e) => setForm({ ...form, maxPaidBatchesPerDay: e.target.value })}
              />
            </Field>
            <Field id="cp-rate" label="Price per listing (USD)">
              <Input
                id="cp-rate"
                type="number"
                min={0}
                step="0.001"
                value={form.rateUsd}
                onChange={(e) => setForm({ ...form, rateUsd: e.target.value })}
              />
            </Field>
            <Field id="cp-daily" label="Daily spend ceiling (USD, optional)">
              <Input
                id="cp-daily"
                type="number"
                min={0}
                step="0.01"
                value={form.dailyBudgetUsd}
                onChange={(e) => setForm({ ...form, dailyBudgetUsd: e.target.value })}
              />
            </Field>
            <Field id="cp-monthly" label="Monthly spend ceiling (USD, optional)">
              <Input
                id="cp-monthly"
                type="number"
                min={0}
                step="0.01"
                value={form.monthlyBudgetUsd}
                onChange={(e) => setForm({ ...form, monthlyBudgetUsd: e.target.value })}
              />
            </Field>
            <Field id="cp-linecap" label="Shared line monthly cap (USD, optional)">
              <Input
                id="cp-linecap"
                type="number"
                min={0}
                step="0.01"
                value={form.lineMonthlyCapUsd}
                onChange={(e) => setForm({ ...form, lineMonthlyCapUsd: e.target.value })}
              />
            </Field>
            <Field id="cp-slots" label="Daily slots (optional)">
              <Input
                id="cp-slots"
                type="number"
                min={0}
                value={form.dailySlots}
                onChange={(e) => setForm({ ...form, dailySlots: e.target.value })}
              />
            </Field>
            <Field id="cp-reserve" label="Reserve days">
              <Input
                id="cp-reserve"
                type="number"
                min={1}
                max={30}
                value={form.reserveDays}
                onChange={(e) => setForm({ ...form, reserveDays: e.target.value })}
              />
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => void runPreview()}
            >
              Preview
            </Button>
            <Button type="submit" disabled={busy}>
              Save draft
            </Button>
          </div>
          {message ? (
            <p role="status" className="text-13 text-text">
              {message}
            </p>
          ) : null}
          {preview ? (
            <section
              aria-label="Preview result"
              className="rounded-card border border-border bg-subtle/40 p-4 text-13"
            >
              <h4 className="text-sm font-semibold text-text">
                Preview{" "}
                {preview.researchOnly ? "· Research only" : "· Buying allowed when activated"}
              </h4>
              <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_minmax(0,1fr)]">
                <dt className="text-text-muted">Scope</dt>
                <dd>{preview.scope.pairs.join(", ")}</dd>
                <dt className="text-text-muted">Website and phone rules</dt>
                <dd>
                  {preview.scope.websiteRule} {preview.scope.phoneRule}
                </dd>
                <dt className="text-text-muted">Demand and shortage</dt>
                <dd>
                  {preview.forecast.demand} slots needed, {preview.forecast.compatibleAvailable}{" "}
                  available, shortage {preview.forecast.shortage}. Pending review:{" "}
                  {preview.forecast.pendingReview}.
                </dd>
                <dt className="text-text-muted">Expected usable output</dt>
                <dd>
                  {preview.estimate.rawEstimate === null
                    ? preview.estimate.reason
                    : `${String(preview.estimate.rawEstimate)} raw rows needed (${preview.estimate.reason}; sample ${String(preview.estimate.sampleSize)}).`}
                </dd>
                <dt className="text-text-muted">Rotation</dt>
                <dd>
                  {preview.forecast.rotation.length
                    ? preview.forecast.rotation.map((r) => r.pairKey).join(" → ")
                    : "No enabled pair"}
                  {preview.forecast.held.length
                    ? ` · Held: ${preview.forecast.held.map((h) => `${h.pairKey} (${h.reason})`).join(", ")}`
                    : ""}
                </dd>
                <dt className="text-text-muted">Maximum authorised charge</dt>
                <dd>{usd(preview.maxAuthorizedChargeMicroUsd)}</dd>
                <dt className="text-text-muted">Budget left</dt>
                <dd>
                  Daily {usd(preview.budgetLeftMicroUsd.daily)} · Monthly{" "}
                  {usd(preview.budgetLeftMicroUsd.monthly)}
                </dd>
              </dl>
              {preview.blockers.length ? (
                <div className="mt-3">
                  <p className="font-medium text-text">Blockers</p>
                  <ul className="mt-1 list-disc pl-5 text-text-muted">
                    {preview.blockers.map((b) => (
                      <li key={b.code}>{b.message}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="mt-3 text-text">No blockers. Save the draft, then activate it.</p>
              )}
            </section>
          ) : null}
        </form>
      ) : null}

      {plans.isPending ? (
        <p className="text-13 text-text-muted">Loading campaign plans…</p>
      ) : plans.isError ? (
        <p className="text-13 text-danger">Could not load campaign plans. Try again.</p>
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title={all.length ? "No plans with this status" : "No campaign plans yet"}
          description={
            all.length
              ? "Choose another status to see more plans."
              : "Create a plan to forecast demand and set spending limits."
          }
        />
      ) : (
        <ul
          aria-label="Campaign plans"
          className="divide-y divide-border rounded-card border border-border bg-surface"
        >
          {rows.map((plan) => (
            <li key={plan.id} className="p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-sm font-semibold text-text">{plan.name}</p>
                  <p className="mt-0.5 text-13 text-text-muted">
                    {lines.find((l) => l.id === plan.businessLineId)?.name ?? plan.businessLineId} ·{" "}
                    {modeLabels[plan.mode] ?? plan.mode} · Revision {plan.revision} ·{" "}
                    {plan.segments.length} pair{plan.segments.length === 1 ? "" : "s"}
                  </p>
                </div>
                <Badge tone={statusTone[plan.status] ?? "neutral"}>
                  {plan.status === "completed" ? "Stopped" : plan.status}
                </Badge>
              </div>
              <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-13 text-text-muted">
                <div className="flex gap-1">
                  <dt>Daily ceiling</dt>
                  <dd className="tabular-nums text-text">{usd(plan.dailyBudgetMicroUsd)}</dd>
                </div>
                <div className="flex gap-1">
                  <dt>Monthly ceiling</dt>
                  <dd className="tabular-nums text-text">{usd(plan.monthlyBudgetMicroUsd)}</dd>
                </div>
                <div className="flex gap-1">
                  <dt>Batches per day</dt>
                  <dd className="tabular-nums text-text">{plan.maxPaidBatchesPerDay}</dd>
                </div>
                <div className="flex gap-1">
                  <dt>Listings per batch</dt>
                  <dd className="tabular-nums text-text">{plan.maxListingsPerBatch}</dd>
                </div>
              </dl>
              {plan.segments.some((s) => s.held) ? (
                <p className="mt-2 text-13 text-warning">
                  Held pair:{" "}
                  {plan.segments
                    .filter((s) => s.held)
                    .map((s) => `${s.pairKey} (${s.holdReason ?? "Held"})`)
                    .join(", ")}
                </p>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                {plan.status === "draft" || plan.status === "paused" ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={() => void activate(plan)}
                  >
                    <Play aria-hidden className="size-4" /> Activate schedule
                  </Button>
                ) : null}
                {plan.status === "active" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void action(plan, "pause")}
                  >
                    <Pause aria-hidden className="size-4" /> Pause
                  </Button>
                ) : null}
                {plan.status === "paused" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void action(plan, "resume")}
                  >
                    <Play aria-hidden className="size-4" /> Resume
                  </Button>
                ) : null}
                {plan.status === "active" || plan.status === "paused" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void action(plan, "stop")}
                  >
                    <Square aria-hidden className="size-4" /> Stop future searches
                  </Button>
                ) : null}
                {plan.status !== "archived" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      setForm(planToForm(plan));
                      setOpen(true);
                      setPreview(null);
                      setMessage(null);
                    }}
                  >
                    Edit
                  </Button>
                ) : null}
                {plan.status !== "archived" ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => {
                      void api(`/api/unified/campaigns/${plan.id}/archive`, { method: "POST" })
                        .then(() => refresh())
                        .catch((err: unknown) => toastError(err));
                    }}
                  >
                    Archive
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {me?.permissions["sourcing.settings"] ? <CutoverPanel lines={lines} /> : null}
    </div>
  );
}
