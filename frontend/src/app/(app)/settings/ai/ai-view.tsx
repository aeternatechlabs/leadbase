"use client";

import { handoffReasonLabels, type HandoffReason } from "@leadbase/shared";
import { Button, ChipToggle, Field, Input, SettingsCard, Switch, toast } from "@leadbase/ui";
import { useQuery } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { PageHeader } from "@/components/app-shell";
import { FreshSessionFields, FreshSessionNotice } from "@/components/fresh-session";
import { InlineAlert } from "@/components/inline-alert";
import { WeekdayPicker } from "@/components/weekday-picker";
import { AiProgrammes } from "./ai-programmes";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { callApi, useAiCallSettings, type AiCallSettings } from "@/lib/ai-calls-api";
import { ApiError } from "@/lib/api";
import {
  waApi,
  waKeys,
  type AiSettings,
  type BudgetSettings,
  type BudgetToday,
  type WhatsappSettings,
} from "@/lib/whatsapp-api";

const topics: HandoffReason[] = ["price", "negotiation", "complaint", "legal", "human_request"];

function Card({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <SettingsCard title={title} description={description}>
      <div className="flex flex-col gap-4 p-5">{children}</div>
    </SettingsCard>
  );
}

function Area({
  id,
  label,
  hint,
  value,
  onChange,
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <Field id={id} label={label} hint={hint}>
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={3}
        maxLength={500}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="w-full rounded-input border border-border-control bg-surface px-3 py-2 text-sm text-text"
      />
    </Field>
  );
}

function useSave() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  async function run(fn: () => Promise<unknown>, done: string) {
    setPending(true);
    try {
      await fn();
      setError(undefined);
      toast.success(done);
    } catch (err) {
      if (err instanceof ApiError && err.code === "validation_failed") setError(err.message);
      else toastError(err);
    } finally {
      setPending(false);
    }
  }
  return { pending, error, run };
}

function AiForm({ initial, model }: { initial: AiSettings; model: string | null }) {
  const [ai, setAi] = useState(initial);
  const save = useSave();
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void save.run(() => waApi.setAi(ai), "AI settings saved");
      }}
      noValidate
    >
      <Card
        title="AI receptionist"
        description="How the assistant answers, and when it hands a conversation to a person."
      >
        {save.error ? <InlineAlert>{save.error}</InlineAlert> : null}
        <p className="text-13 text-text-muted">
          Model: <span className="font-mono">{model ?? "not connected"}</span> (set by GEMINI_MODEL
          on the server). The AI always says it is an assistant, never states prices and always
          offers a person.
        </p>
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-text">AI replies on</p>
            <p className="text-13 text-text-muted">
              When off, every new message goes straight to a person.
            </p>
          </div>
          <Switch
            checked={ai.enabled}
            aria-label="AI replies on"
            onCheckedChange={(v) => setAi({ ...ai, enabled: v === true })}
          />
        </div>
        <div className="flex flex-wrap gap-4">
          <Field
            id="ai-threshold"
            label="Confidence threshold"
            hint="Below this the AI hands off. Default 0.7."
          >
            <Input
              id="ai-threshold"
              type="number"
              step={0.05}
              min={0}
              max={1}
              value={ai.confidenceThreshold}
              onChange={(e) => setAi({ ...ai, confidenceThreshold: Number(e.target.value) })}
              className="w-28"
              aria-describedby="ai-threshold-hint"
            />
          </Field>
          <Field
            id="ai-escalate"
            label="Escalate after (minutes)"
            hint="Unanswered handoffs go to admins, in business hours."
          >
            <Input
              id="ai-escalate"
              type="number"
              min={5}
              max={240}
              value={ai.escalateAfterMinutes}
              onChange={(e) => setAi({ ...ai, escalateAfterMinutes: Number(e.target.value) })}
              className="w-28"
              aria-describedby="ai-escalate-hint"
            />
          </Field>
        </div>
        <div>
          <p className="mb-2 text-sm font-medium text-text">Always hand off these topics</p>
          <div className="flex flex-wrap gap-1.5">
            {topics.map((t) => {
              const on = ai.handoffTopics.includes(t);
              return (
                <ChipToggle
                  key={t}
                  on={on}
                  onClick={() =>
                    setAi({
                      ...ai,
                      handoffTopics: on
                        ? ai.handoffTopics.filter((x) => x !== t)
                        : [...ai.handoffTopics, t],
                    })
                  }
                >
                  {on ? <Check aria-hidden /> : null}
                  {handoffReasonLabels[t]}
                </ChipToggle>
              );
            })}
          </div>
        </div>
        <Area
          id="ai-tone"
          label="Tone"
          value={ai.tone}
          onChange={(tone) => setAi({ ...ai, tone })}
        />
        <div className="flex items-center justify-end border-t border-border pt-4">
          <Button type="submit" disabled={save.pending}>
            {save.pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
            Save AI settings
          </Button>
        </div>
      </Card>
    </form>
  );
}

function WhatsappForm({ initial }: { initial: WhatsappSettings }) {
  const [w, setW] = useState(initial);
  const [keywords, setKeywords] = useState(initial.optOutKeywords.join(", "));
  const save = useSave();
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        const optOutKeywords = keywords
          .split(",")
          .map((k) => k.trim())
          .filter(Boolean);
        void save.run(() => waApi.setWhatsapp({ ...w, optOutKeywords }), "WhatsApp settings saved");
      }}
      noValidate
    >
      <Card
        title="WhatsApp replies"
        description="The automatic replies the assistant sends on WhatsApp."
      >
        {save.error ? <InlineAlert>{save.error}</InlineAlert> : null}
        <Field
          id="wa-keywords"
          label="Opt-out keywords"
          hint="Comma-separated. The whole message must match; it stops every channel."
        >
          <Input
            id="wa-keywords"
            value={keywords}
            onChange={(e) => setKeywords(e.target.value)}
            aria-describedby="wa-keywords-hint"
          />
        </Field>
        <Area
          id="wa-optout"
          label="Opt-out confirmation"
          value={w.optOutConfirmation}
          onChange={(v) => setW({ ...w, optOutConfirmation: v })}
        />
        <Area
          id="wa-handoff"
          label="When the AI hands off (in hours)"
          value={w.handoffReply}
          onChange={(v) => setW({ ...w, handoffReply: v })}
        />
        <Area
          id="wa-ooh"
          label="When the AI hands off (outside hours)"
          hint="{start} becomes the support opening time."
          value={w.outOfHoursReply}
          onChange={(v) => setW({ ...w, outOfHoursReply: v })}
        />
        <div className="flex items-center justify-end border-t border-border pt-4">
          <Button type="submit" disabled={save.pending}>
            {save.pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
            Save WhatsApp settings
          </Button>
        </div>
      </Card>
    </form>
  );
}

function BudgetForm({ initial, today }: { initial: BudgetSettings; today: BudgetToday }) {
  const [b, setB] = useState(initial);
  const save = useSave();
  const pct = (p: "gemini" | "meta" | "sarvam") =>
    today[p].cap ? Math.round((today[p].spent / today[p].cap) * 100) : 0;
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void save.run(() => waApi.setBudgets(b), "Budgets saved");
      }}
      noValidate
    >
      <Card
        title="Daily budgets"
        description="Caps on what automation may spend each day, per provider."
      >
        {save.error ? <InlineAlert>{save.error}</InlineAlert> : null}
        <p className="text-13 text-text-muted">
          At 80% admins get an alert. At 100% automated use stops for the day; people can still
          reply by hand.
        </p>
        <div className="flex flex-wrap gap-6">
          <Field
            id="b-gemini"
            label="Gemini (USD per day)"
            hint={`Today: $${today.gemini.spent.toFixed(4)} (${pct("gemini")}%)`}
          >
            <Input
              id="b-gemini"
              type="number"
              step={0.5}
              min={0}
              value={b.geminiUsdPerDay}
              onChange={(e) => setB({ ...b, geminiUsdPerDay: Number(e.target.value) })}
              className="w-32"
              aria-describedby="b-gemini-hint"
            />
          </Field>
          <Field
            id="b-meta"
            label="WhatsApp templates (₹ per day)"
            hint={`Today: ₹${today.meta.spent.toFixed(2)} (${pct("meta")}%)`}
          >
            <Input
              id="b-meta"
              type="number"
              step={10}
              min={0}
              value={b.metaInrPerDay}
              onChange={(e) => setB({ ...b, metaInrPerDay: Number(e.target.value) })}
              className="w-32"
              aria-describedby="b-meta-hint"
            />
          </Field>
          <Field
            id="b-sarvam"
            label="Daily AI budget (₹)"
            hint={`Today: ₹${today.sarvam.spent.toFixed(2)} (${pct("sarvam")}%)`}
          >
            <Input
              id="b-sarvam"
              type="number"
              step={50}
              min={0}
              max={50_000}
              value={b.sarvamInrPerDay}
              onChange={(e) => setB({ ...b, sarvamInrPerDay: Number(e.target.value) })}
              className="w-32"
              aria-describedby="b-sarvam-hint"
            />
          </Field>
        </div>
        <div className="flex items-center justify-end border-t border-border pt-4">
          <Button type="submit" disabled={save.pending}>
            {save.pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
            Save budgets
          </Button>
        </div>
      </Card>
    </form>
  );
}

/** AI calls (§11.3, §13): whether recordings are stored, the transfer number and attempts. Retention is in Calls and dialer. */
function AiCallsForm({
  initial,
  outbound,
}: {
  initial: AiCallSettings;
  outbound: NonNullable<AiCallSettings["callingWindow"]>;
}) {
  const [s, setS] = useState(initial);
  const [transfer, setTransfer] = useState(initial.transferNumber ?? "");
  const save = useSave();
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        const transferNumber = transfer.replace(/[\s-]/g, "") || null;
        void save.run(
          () => callApi.setSettings({ ...s, transferNumber }),
          "AI call settings saved",
        );
      }}
      noValidate
    >
      <Card title="AI calls" description="Recordings, transfers and how often a number is called.">
        {save.error ? <InlineAlert>{save.error}</InlineAlert> : null}
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-text">Store AI call recordings</p>
            <p className="text-13 text-text-muted">
              Sarvam records every connected AI call. When this is on, Leadbase copies the recording
              and shows it on the lead. Transcripts and outcomes are stored either way.
            </p>
          </div>
          <Switch
            checked={s.storeRecordings}
            aria-label="Store AI call recordings"
            onCheckedChange={(v) => setS({ ...s, storeRecordings: v === true })}
          />
        </div>
        <div className="flex flex-wrap gap-4">
          <Field
            id="calls-transfer"
            label="Transfer during support hours (set in the Sarvam agent)"
            hint='Who takes "speak to a person" in support hours. Empty turns transfers off.'
          >
            <Input
              id="calls-transfer"
              inputMode="tel"
              placeholder="+91…"
              value={transfer}
              onChange={(e) => setTransfer(e.target.value)}
              className="w-48 font-mono"
              aria-describedby="calls-transfer-hint"
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field id="ai-attempts" label="Maximum attempts per number">
            <Input
              id="ai-attempts"
              type="number"
              min={1}
              max={3}
              value={s.maxAttempts}
              onChange={(e) => setS({ ...s, maxAttempts: Number(e.target.value) })}
            />
          </Field>
          <Field id="ai-gap" label="Hours between attempts">
            <Input
              id="ai-gap"
              type="number"
              min={4}
              max={72}
              value={s.hoursBetweenAttempts}
              onChange={(e) => setS({ ...s, hoursBetweenAttempts: Number(e.target.value) })}
            />
          </Field>
          <Field id="ai-apify-budget" label="Monthly sourcing budget (USD)">
            <Input
              id="ai-apify-budget"
              type="number"
              min={0}
              step="0.01"
              value={s.monthlyBudgetUsd}
              onChange={(e) => setS({ ...s, monthlyBudgetUsd: Number(e.target.value) })}
            />
          </Field>
        </div>
        <label className="flex items-center gap-3 text-sm">
          <Switch
            checked={Boolean(s.callingWindow)}
            onCheckedChange={(custom) => setS({ ...s, callingWindow: custom ? outbound : null })}
          />
          Set a narrower calling window
        </label>
        {s.callingWindow ? (
          <div className="grid gap-3">
            <WeekdayPicker
              label="AI calling days"
              value={s.callingWindow.days}
              onChange={(days) =>
                setS({ ...s, callingWindow: { ...(s.callingWindow ?? outbound), days } })
              }
            />
            <div className="grid grid-cols-2 gap-3">
              <Field id="calls-start" label="Start time (IST)">
                <Input
                  id="calls-start"
                  type="time"
                  min={outbound.start}
                  max={outbound.end}
                  value={s.callingWindow.start}
                  onChange={(e) =>
                    setS({
                      ...s,
                      callingWindow: { ...(s.callingWindow ?? outbound), start: e.target.value },
                    })
                  }
                />
              </Field>
              <Field id="calls-end" label="End time (IST)">
                <Input
                  id="calls-end"
                  type="time"
                  min={outbound.start}
                  max={outbound.end}
                  value={s.callingWindow.end}
                  onChange={(e) =>
                    setS({
                      ...s,
                      callingWindow: { ...(s.callingWindow ?? outbound), end: e.target.value },
                    })
                  }
                />
              </Field>
            </div>
          </div>
        ) : null}
        <div className="flex items-center justify-end border-t border-border pt-4">
          <Button type="submit" disabled={save.pending}>
            {save.pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
            Save AI call settings
          </Button>
        </div>
      </Card>
    </form>
  );
}

export function AiSettingsView() {
  const ai = useQuery({ queryKey: waKeys.ai, queryFn: waApi.getAi });
  const wa = useQuery({ queryKey: waKeys.whatsapp, queryFn: waApi.getWhatsapp });
  const budgets = useQuery({ queryKey: waKeys.budgets, queryFn: waApi.getBudgets });
  const calls = useAiCallSettings();
  const programmes = useQuery({
    queryKey: ["settings", "ai-calls", "programmes"],
    queryFn: callApi.programmes,
  });
  const failed = [ai, wa, budgets, calls, programmes].find((q) => q.isError);
  return (
    <>
      <PageHeader
        title="AI, WhatsApp and calls"
        description="How the WhatsApp assistant and the AI caller behave, and their daily budgets."
      />
      {failed ? (
        <ListError
          error={failed.error}
          onRetry={() =>
            void Promise.all([
              ai.refetch(),
              wa.refetch(),
              budgets.refetch(),
              calls.refetch(),
              programmes.refetch(),
            ])
          }
        />
      ) : !ai.data || !wa.data || !budgets.data || !calls.data || !programmes.data ? (
        <ListSkeleton label="Loading settings" rows={6} />
      ) : (
        <div className="flex max-w-3xl flex-col gap-6">
          <FreshSessionNotice className="" />
          <FreshSessionFields>
            <AiForm initial={ai.data.ai} model={ai.data.model} />
          </FreshSessionFields>
          <WhatsappForm initial={wa.data.whatsapp} />
          <FreshSessionFields>
            <AiCallsForm initial={calls.data.aiCalls} outbound={programmes.data.outbound} />
            <AiProgrammes />
            <BudgetForm initial={budgets.data.budgets} today={budgets.data.today} />
          </FreshSessionFields>
        </div>
      )}
    </>
  );
}
