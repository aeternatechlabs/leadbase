"use client";

import { handoffReasonLabels, type HandoffReason } from "@leadbase/shared";
import { Button, Checkbox, Field, Input, Label, toast } from "@leadbase/ui";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { PageHeader } from "@/components/app-shell";
import { InlineAlert } from "@/components/inline-alert";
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

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-4 rounded-card border border-border bg-surface p-5">
      <legend className="px-1 text-base font-semibold text-text">{title}</legend>
      {children}
    </fieldset>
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
      <Card title="AI receptionist">
        {save.error ? <InlineAlert>{save.error}</InlineAlert> : null}
        <p className="text-13 text-text-muted">
          Model: <span className="font-mono">{model ?? "not connected"}</span> (set by GEMINI_MODEL
          on the server). The AI always says it is an assistant, never states prices and always
          offers a person.
        </p>
        <div className="flex items-start gap-3">
          <Checkbox
            id="ai-on"
            checked={ai.enabled}
            onCheckedChange={(v) => setAi({ ...ai, enabled: v === true })}
          />
          <div>
            <Label htmlFor="ai-on">AI replies on</Label>
            <p className="text-13 text-text-muted">
              When off, every new message goes straight to a person.
            </p>
          </div>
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
          <div className="flex flex-wrap gap-4">
            {topics.map((t) => (
              <div key={t} className="flex items-center gap-2">
                <Checkbox
                  id={`topic-${t}`}
                  checked={ai.handoffTopics.includes(t)}
                  onCheckedChange={(on) =>
                    setAi({
                      ...ai,
                      handoffTopics:
                        on === true
                          ? [...ai.handoffTopics, t]
                          : ai.handoffTopics.filter((x) => x !== t),
                    })
                  }
                />
                <Label htmlFor={`topic-${t}`}>{handoffReasonLabels[t]}</Label>
              </div>
            ))}
          </div>
        </div>
        <Area
          id="ai-tone"
          label="Tone"
          value={ai.tone}
          onChange={(tone) => setAi({ ...ai, tone })}
        />
        <div>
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
      <Card title="WhatsApp replies">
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
        <div>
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
      <Card title="Daily budgets">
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
            label="Sarvam AI calls (₹ per day)"
            hint={`Today: ₹${today.sarvam.spent.toFixed(2)} (${pct("sarvam")}%)`}
          >
            <Input
              id="b-sarvam"
              type="number"
              step={50}
              min={0}
              value={b.sarvamInrPerDay}
              onChange={(e) => setB({ ...b, sarvamInrPerDay: Number(e.target.value) })}
              className="w-32"
              aria-describedby="b-sarvam-hint"
            />
          </Field>
        </div>
        <div>
          <Button type="submit" disabled={save.pending}>
            {save.pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
            Save budgets
          </Button>
        </div>
      </Card>
    </form>
  );
}

/** AI calls (§11.3, §13): whether recordings are stored, the transfer number, attempts, retention. */
function AiCallsForm({ initial }: { initial: AiCallSettings }) {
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
      <Card title="AI calls">
        {save.error ? <InlineAlert>{save.error}</InlineAlert> : null}
        <div className="flex items-start gap-3">
          <Checkbox
            id="calls-store"
            checked={s.storeRecordings}
            onCheckedChange={(v) => setS({ ...s, storeRecordings: v === true })}
          />
          <div>
            <Label htmlFor="calls-store">Store AI call recordings</Label>
            <p className="text-13 text-text-muted">
              Sarvam records every connected AI call. When this is on, Leadbase copies the recording
              and shows it on the lead. Transcripts and outcomes are stored either way.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-4">
          <Field
            id="calls-transfer"
            label="Transfer number"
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
          <Field id="calls-retention" label="Keep recordings (days)" hint="Default 90.">
            <Input
              id="calls-retention"
              type="number"
              min={1}
              max={730}
              value={s.retentionDays}
              onChange={(e) => setS({ ...s, retentionDays: Number(e.target.value) })}
              className="w-28"
              aria-describedby="calls-retention-hint"
            />
          </Field>
        </div>
        <p className="text-13 text-text-muted">
          Each number gets at most {s.maxAttempts} attempts per campaign, at least{" "}
          {s.hoursBetweenAttempts} hours apart (TRAI rule). Real customers are called only in the
          outbound hours; listed test numbers at any time.
        </p>
        <div>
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
  const failed = [ai, wa, budgets, calls].find((q) => q.isError);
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
            void Promise.all([ai.refetch(), wa.refetch(), budgets.refetch(), calls.refetch()])
          }
        />
      ) : !ai.data || !wa.data || !budgets.data || !calls.data ? (
        <ListSkeleton label="Loading settings" rows={6} />
      ) : (
        <div className="flex max-w-3xl flex-col gap-6">
          <AiForm initial={ai.data.ai} model={ai.data.model} />
          <WhatsappForm initial={wa.data.whatsapp} />
          <AiCallsForm initial={calls.data.aiCalls} />
          <BudgetForm initial={budgets.data.budgets} today={budgets.data.today} />
        </div>
      )}
    </>
  );
}
