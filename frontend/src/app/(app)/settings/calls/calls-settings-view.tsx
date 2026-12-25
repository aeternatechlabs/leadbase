"use client";

import { recordingRuleLabels, recordingRules, type RecordingRule } from "@leadbase/shared";
import {
  Button,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SettingsCard,
  Switch,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Trash2 } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { PageHeader } from "@/components/app-shell";
import { FreshSessionFields, FreshSessionNotice } from "@/components/fresh-session";
import { InlineAlert } from "@/components/inline-alert";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError, useUsers, type User } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import {
  callsApi,
  callsKeys,
  useCallTypes,
  useDialerSettings,
  useNumbersSettings,
  useRecordingSettings,
  type CallType,
  type DialerSettings,
  type NumbersSettings,
  type RecordingSettings,
} from "@/lib/calls-api";
import { formatPhone } from "@/lib/format";

// Settings → Calls and dialer (MASTER-PLAN §13): call types and their recording rules, Record
// all calls, the recording notice in EN/HI/KN, retention, agent mobiles, and the dialer.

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

function useSave() {
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  async function run(fn: () => Promise<unknown>, done: string) {
    setPending(true);
    try {
      await fn();
      setError(undefined);
      await Promise.all(
        [["call-types"], ["settings"], ["dialer"], ["users"]].map((k) =>
          qc.invalidateQueries({ queryKey: k }),
        ),
      );
      toast.success(done);
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.code === "validation_failed") {
        const first = err.details ? Object.values(err.details)[0]?.[0] : undefined;
        setError(first ?? err.message);
      } else toastError(err);
      return false;
    } finally {
      setPending(false);
    }
  }
  return { pending, error, run };
}

function RuleSelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: RecordingRule;
  onChange: (v: RecordingRule) => void;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as RecordingRule)}>
      <SelectTrigger id={id} className="h-8 w-full max-w-40" aria-label="Recording rule">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {recordingRules.map((r) => (
          <SelectItem key={r} value={r}>
            {recordingRuleLabels[r]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function TypeRow({ type }: { type: CallType }) {
  const [t, setT] = useState(type);
  const save = useSave();
  const dirty =
    t.name !== type.name ||
    t.purpose !== type.purpose ||
    t.recordingRule !== type.recordingRule ||
    t.defaultOn !== type.defaultOn;
  return (
    <TableRow>
      <TableCell>
        <label htmlFor={`ct-name-${type.id}`} className="sr-only">
          Name
        </label>
        <Input
          id={`ct-name-${type.id}`}
          value={t.name}
          onChange={(e) => setT({ ...t, name: e.target.value })}
          className="h-8 w-48"
        />
        {type.key === "inbound" ? (
          <p className="mt-1 text-xs text-text-muted">The rule for inbound calls</p>
        ) : null}
      </TableCell>
      <TableCell>
        <Select
          value={t.purpose}
          onValueChange={(v) => setT({ ...t, purpose: v as "service" | "promotional" })}
          disabled={type.key === "inbound"}
        >
          <SelectTrigger className="h-8 w-36" aria-label={`Purpose of ${type.name}`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="service">Service</SelectItem>
            <SelectItem value="promotional">Promotional</SelectItem>
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell>
        <RuleSelect
          id={`ct-rule-${type.id}`}
          value={t.recordingRule}
          onChange={(v) => setT({ ...t, recordingRule: v })}
        />
      </TableCell>
      <TableCell>
        {t.recordingRule === "agent" ? (
          <label className="flex items-center gap-2 text-13">
            <Switch
              checked={t.defaultOn}
              aria-label={`Record ${t.name} calls by default`}
              onCheckedChange={(v) => setT({ ...t, defaultOn: v === true })}
            />
            Starts on
          </label>
        ) : (
          <span className="text-13 text-text-muted">—</span>
        )}
      </TableCell>
      <TableCell className="text-right">
        <div className="flex justify-end gap-2">
          {dirty ? (
            <Button
              size="sm"
              disabled={save.pending}
              onClick={() =>
                void save.run(
                  () =>
                    callsApi.updateType(type.id, {
                      name: t.name.trim(),
                      purpose: t.purpose,
                      recordingRule: t.recordingRule,
                      defaultOn:
                        t.recordingRule === "agent" ? t.defaultOn : t.recordingRule === "always",
                    }),
                  "Call type saved",
                )
              }
            >
              Save
            </Button>
          ) : null}
          {type.key !== "inbound" ? (
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Remove ${type.name}`}
              onClick={() => void save.run(() => callsApi.deleteType(type.id), "Call type removed")}
            >
              <Trash2 aria-hidden />
            </Button>
          ) : null}
        </div>
        {save.error ? <p className="text-13 text-danger">{save.error}</p> : null}
      </TableCell>
    </TableRow>
  );
}

function CallTypes({ types }: { types: CallType[] }) {
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState<"service" | "promotional">("service");
  const [rule, setRule] = useState<RecordingRule>("agent");
  const [defaultOn, setDefaultOn] = useState(false);
  const save = useSave();
  return (
    <Card title="Call types and recording rules">
      <p className="text-13 text-text-muted">
        Service calls always use the ordinary number. Promotional calls use the 140-series number,
        or the ordinary number while an admin allows it in Settings → Compliance. Agents can choose
        recording for each call.
      </p>
      <div className="flex flex-wrap gap-2">
        {types.length ? null : (
          <p className="text-13 text-text-muted">No call types yet. Add the first one below.</p>
        )}
      </div>
      <Table>
        <TableCaption>Call types</TableCaption>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>Name</TableHead>
            <TableHead>Purpose</TableHead>
            <TableHead>Recording</TableHead>
            <TableHead>Default</TableHead>
            <TableHead className="text-right">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {types.map((t) => (
            <TypeRow
              key={`${t.id}:${t.name}:${t.purpose}:${t.recordingRule}:${String(t.defaultOn)}`}
              type={t}
            />
          ))}
        </TableBody>
      </Table>
      <form
        className="flex flex-wrap items-end gap-3 border-t border-border pt-4"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          void save
            .run(
              () =>
                callsApi.createType({
                  name: name.trim(),
                  purpose,
                  recordingRule: rule,
                  defaultOn: rule === "agent" ? defaultOn : rule === "always",
                }),
              "Call type added",
            )
            .then((ok) => {
              if (ok) {
                setName("");
                setPurpose("service");
              }
            });
        }}
      >
        <Field id="ct-new" label="New call type">
          <Input
            id="ct-new"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="h-8 w-full max-w-48"
          />
        </Field>
        <Field id="ct-new-series" label="Purpose">
          <Select value={purpose} onValueChange={(v) => setPurpose(v as "service" | "promotional")}>
            <SelectTrigger id="ct-new-series" className="w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="service">Service</SelectItem>
              <SelectItem value="promotional">Promotional</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <RuleSelect id="ct-new-rule" value={rule} onChange={setRule} />
        {rule === "agent" ? (
          <label className="flex h-8 items-center gap-2 text-13">
            <Switch
              checked={defaultOn}
              aria-label="Record by default"
              onCheckedChange={(v) => setDefaultOn(v === true)}
            />
            Starts on
          </label>
        ) : null}
        <Button type="submit" size="sm" disabled={save.pending || !name.trim()}>
          Add
        </Button>
      </form>
      {save.error ? <InlineAlert>{save.error}</InlineAlert> : null}
    </Card>
  );
}

function RecordingForm({ initial }: { initial: RecordingSettings }) {
  const [r, setR] = useState(initial);
  const save = useSave();
  const langs = [
    { key: "en", label: "English" },
    { key: "hi", label: "Hindi" },
    { key: "kn", label: "Kannada" },
  ] as const;
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void save.run(async () => {
          const res = await callsApi.setRecordingSettings(r);
          const failed = Object.entries(res.clips)
            .filter(([, ok]) => !ok)
            .map(([k]) => k);
          if (failed.length)
            toast(
              `Notice audio for ${failed.join(", ")} not generated; those calls use the Vobiz voice.`,
            );
        }, "Recording settings saved");
      }}
      noValidate
    >
      <Card
        title="Recording"
        description="The notice customers hear, and how long recordings are kept."
      >
        {save.error ? <InlineAlert>{save.error}</InlineAlert> : null}
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-text">Record all calls</p>
            <p className="text-13 text-text-muted">
              Overrides every call type’s rule, except contacts marked “Do not record”.
            </p>
          </div>
          <Switch
            checked={r.recordAll}
            aria-label="Record all calls"
            onCheckedChange={(v) => setR({ ...r, recordAll: v === true })}
          />
        </div>
        <p className="text-13 text-text-muted">
          The customer hears this notice in their language whenever recording starts. Hindi and
          Kannada are spoken by Sarvam; English is used for other languages.
        </p>
        {langs.map((l) => (
          <Field key={l.key} id={`notice-${l.key}`} label={`Notice (${l.label})`}>
            <textarea
              id={`notice-${l.key}`}
              lang={l.key}
              value={r.notice[l.key]}
              onChange={(e) => setR({ ...r, notice: { ...r.notice, [l.key]: e.target.value } })}
              rows={2}
              maxLength={300}
              className="w-full rounded-input border border-border-control bg-surface px-3 py-2 text-sm text-text"
            />
          </Field>
        ))}
        <Field
          id="rec-retention"
          label="Keep recordings (days)"
          hint="Team and AI call recordings are deleted after this unless marked Keep. Default 90."
        >
          <Input
            id="rec-retention"
            type="number"
            min={1}
            max={730}
            value={r.retentionDays}
            onChange={(e) => setR({ ...r, retentionDays: Number(e.target.value) })}
            className="w-28"
            aria-describedby="rec-retention-hint"
          />
        </Field>
        <div className="flex items-center justify-end border-t border-border pt-4">
          <Button type="submit" disabled={save.pending}>
            {save.pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
            Save recording settings
          </Button>
        </div>
      </Card>
    </form>
  );
}

function MobileRow({ user }: { user: User }) {
  const [mobile, setMobile] = useState(user.mobileE164 ?? "");
  const save = useSave();
  const id = `mobile-${user.id}`;
  return (
    <TableRow>
      <TableCell>
        <span className="font-medium text-text">{user.name}</span>
        <span className="block text-xs text-text-muted">{user.role.name}</span>
      </TableCell>
      <TableCell>
        <label htmlFor={id} className="sr-only">
          Mobile for {user.name}
        </label>
        <Input
          id={id}
          inputMode="tel"
          placeholder="+91…"
          value={mobile}
          onChange={(e) => setMobile(e.target.value)}
          className="h-8 w-48 font-mono"
        />
        {save.error ? <p className="text-13 text-danger">{save.error}</p> : null}
      </TableCell>
      <TableCell>{user.onDuty ? "On duty" : "Off duty"}</TableCell>
      <TableCell className="text-right">
        {mobile.replace(/[\s-]/g, "") !== (user.mobileE164 ?? "") ? (
          <Button
            size="sm"
            disabled={save.pending}
            onClick={() =>
              void save.run(
                () => callsApi.setMobile(user.id, mobile.replace(/[\s-]/g, "") || null),
                "Mobile saved",
              )
            }
          >
            Save
          </Button>
        ) : null}
      </TableCell>
    </TableRow>
  );
}

/** Agent phones: each agent's mobile number and duty state, saved row by row. */
function AgentPhones() {
  const users = useUsers();
  const agents = (users.data?.users ?? []).filter((u) => u.status === "active" && !u.isBreakGlass);
  return (
    <Card
      title="Agent phones"
      description="The agent’s mobile rings first on every call they place, and on-duty agents ring for inbound calls."
    >
      {users.isPending ? (
        <ListSkeleton label="Loading users" rows={2} />
      ) : users.isError ? (
        <ListError error={users.error} onRetry={() => void users.refetch()} />
      ) : (
        <Table>
          <TableCaption>Agent mobiles</TableCaption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>User</TableHead>
              <TableHead>Mobile</TableHead>
              <TableHead>Duty</TableHead>
              <TableHead className="text-right">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {agents.map((u) => (
              <MobileRow key={`${u.id}:${u.mobileE164 ?? ""}`} user={u} />
            ))}
          </TableBody>
        </Table>
      )}
    </Card>
  );
}

function DialerForm({
  initial,
  vobiz,
  callerId,
  has140,
  provider,
  plivo,
  inboundConfigured,
}: {
  initial: DialerSettings;
  vobiz: boolean;
  callerId: string | null;
  has140: boolean;
  provider: "vobiz" | "plivo";
  inboundConfigured: boolean;
  plivo: {
    configured: boolean;
    mode: "test" | "service";
    callerId: string | null;
    missingKeys: string[];
    automaticCallingReady: boolean;
  };
}) {
  const [d, setD] = useState(initial);
  const save = useSave();
  const inbound = useSave();
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void save.run(() => callsApi.setDialerSettings(d), "Dialer settings saved");
      }}
      noValidate
    >
      <Card
        title="Dialer"
        description="How the team dialer places calls, and which numbers it may use."
      >
        {save.error ? <InlineAlert>{save.error}</InlineAlert> : null}
        <dl className="grid gap-4 rounded-input border border-border bg-subtle/50 px-4 py-3 text-13 sm:grid-cols-4">
          <div>
            <dt className="text-text-muted">Active provider</dt>
            <dd className="mt-0.5 font-medium text-text">
              {provider === "vobiz"
                ? `Vobiz · ${vobiz ? "ready" : "not connected"}`
                : `Plivo · ${plivo.mode === "test" ? "test mode" : "live mode"}`}
            </dd>
          </div>
          {provider === "plivo" ? (
            <div>
              <dt className="text-text-muted">Plivo mode</dt>
              <dd className="mt-0.5 font-medium text-text">
                {plivo.mode === "test" ? "Test numbers only" : "Live calls enabled"}
              </dd>
              {plivo.missingKeys.length ? (
                <dd className="mt-1 text-13 text-text-muted">
                  Missing: {plivo.missingKeys.join(", ")}
                </dd>
              ) : null}
            </div>
          ) : null}
          <div>
            <dt className="text-text-muted">Caller ID</dt>
            <dd className="mt-0.5 font-medium text-text">
              {callerId ? <span className="font-mono">{formatPhone(callerId)}</span> : "Not set"}
            </dd>
          </div>
          <div>
            <dt className="text-text-muted">140-series</dt>
            <dd className="mt-0.5 font-medium text-text">
              {has140 ? "Set" : "Not set. See Numbers below."}
            </dd>
          </div>
        </dl>
        <Field
          id="d-provider"
          label="Provider for new calls"
          hint="Switches the provider for new outbound calls. Existing calls keep their original provider."
        >
          <Select
            value={d.provider ?? provider}
            onValueChange={(v) => setD({ ...d, provider: v as "vobiz" | "plivo" })}
          >
            <SelectTrigger id="d-provider" className="w-full max-w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="vobiz" disabled={!vobiz}>
                Vobiz
              </SelectItem>
              <SelectItem
                value="plivo"
                disabled={!plivo.configured || !plivo.automaticCallingReady}
              >
                Plivo
              </SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            id="d-vobiz-number"
            label="Vobiz ordinary caller ID"
            hint="Service calls use this number. Promotional calls use it only while no 140-series number is set and an admin allows it."
          >
            <Input
              id="d-vobiz-number"
              type="tel"
              value={d.vobizCallerId ?? ""}
              placeholder="+91…"
              onChange={(e) => setD({ ...d, vobizCallerId: e.target.value || null })}
            />
          </Field>
          <Field
            id="d-plivo-number"
            label="Plivo ordinary caller ID"
            hint="Service calls use this number. Promotional calls use it only while no 140-series number is set and an admin allows it."
          >
            <Input
              id="d-plivo-number"
              type="tel"
              value={d.plivoCallerId ?? ""}
              placeholder="+91…"
              onChange={(e) => setD({ ...d, plivoCallerId: e.target.value || null })}
            />
          </Field>
        </div>
        <Field
          id="d-plivo-mode"
          label="Plivo calling mode"
          hint="Test mode only calls authorized Plivo test numbers. Service mode enables ordinary live calling."
        >
          <Select
            value={d.plivoMode ?? plivo.mode}
            onValueChange={(v) => setD({ ...d, plivoMode: v as "test" | "service" })}
          >
            <SelectTrigger id="d-plivo-mode" className="w-full max-w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="test">Test numbers only</SelectItem>
              <SelectItem value="service">Live calling</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {provider === "plivo" ? (
          <p className="text-13 text-text-muted">
            For Plivo calls, recording follows the call type’s initial setting. Record and Stop
            controls during the call are unavailable.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-4">
          <Field
            id="d-attempts"
            label="Unanswered attempts per number"
            hint="Within the gap below. TRAI: at most 2."
          >
            <Input
              id="d-attempts"
              type="number"
              min={1}
              max={2}
              value={d.maxAttempts}
              onChange={(e) => setD({ ...d, maxAttempts: Number(e.target.value) })}
              className="w-28"
              aria-describedby="d-attempts-hint"
            />
          </Field>
          <Field id="d-gap" label="Hours between attempts" hint="At least 24.">
            <Input
              id="d-gap"
              type="number"
              min={24}
              max={168}
              value={d.hoursBetweenAttempts}
              onChange={(e) => setD({ ...d, hoursBetweenAttempts: Number(e.target.value) })}
              className="w-28"
              aria-describedby="d-gap-hint"
            />
          </Field>
          <Field
            id="d-email-followup"
            label="Email follow-up after unanswered calls"
            hint="For website enquiries that requested a phone call. Creates one task for the owner."
          >
            <Input
              id="d-email-followup"
              type="number"
              min={1}
              max={10}
              value={d.emailFollowUpAfterUnanswered ?? 2}
              onChange={(e) => setD({ ...d, emailFollowUpAfterUnanswered: Number(e.target.value) })}
              className="w-28"
              aria-describedby="d-email-followup-hint"
            />
          </Field>
          <Field id="d-wrap" label="Wrap-up time (seconds)" hint="After each call.">
            <Input
              id="d-wrap"
              type="number"
              min={0}
              max={600}
              value={d.wrapUpSeconds}
              onChange={(e) => setD({ ...d, wrapUpSeconds: Number(e.target.value) })}
              className="w-28"
              aria-describedby="d-wrap-hint"
            />
          </Field>
          <Field id="d-ring" label="Ring time (seconds)" hint="Per phone.">
            <Input
              id="d-ring"
              type="number"
              min={10}
              max={60}
              value={d.ringSeconds}
              onChange={(e) => setD({ ...d, ringSeconds: Number(e.target.value) })}
              className="w-28"
              aria-describedby="d-ring-hint"
            />
          </Field>
          <Field id="d-inbound" label="Inbound ring">
            <Select
              value={d.inboundRing}
              onValueChange={(v) => setD({ ...d, inboundRing: v as DialerSettings["inboundRing"] })}
            >
              <SelectTrigger id="d-inbound" className="w-full max-w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="simultaneous">All on-duty agents at once</SelectItem>
                <SelectItem value="in_order">One agent at a time, in order</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
          <Button type="submit" disabled={save.pending}>
            {save.pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
            Save dialer settings
          </Button>
          <Button
            variant="secondary"
            disabled={
              inbound.pending ||
              (provider === "vobiz" ? !vobiz : !plivo.configured || plivo.mode !== "test")
            }
            onClick={() =>
              void inbound.run(
                () => callsApi.configureInbound(),
                provider === "plivo"
                  ? "Plivo inbound routing configured"
                  : "Inbound calls now reach Leadbase",
              )
            }
          >
            Connect inbound calls
          </Button>
        </div>
        {provider === "plivo" ? (
          <p className="text-13 text-text-muted">
            {inboundConfigured
              ? "The selected Plivo test DID is connected to Leadbase inbound callbacks."
              : "Connect inbound routing only after selecting an approved Plivo test DID. This changes that DID’s application binding in Plivo."}
          </p>
        ) : null}
        {inbound.error ? <InlineAlert>{inbound.error}</InlineAlert> : null}
      </Card>
    </form>
  );
}

const clean = (v: string) => v.replace(/[\s()-]/g, "") || null;

/**
 * Settings → Calls → Numbers (OUTREACH-BLUEPRINT §2.1): one row per provider. The ordinary number
 * comes from the server and is shown read-only; the 140-series number and the promotional daily
 * cap are typed here.
 */
function NumbersForm() {
  const q = useNumbersSettings();
  if (q.isPending) return <ListSkeleton label="Loading numbers" rows={3} />;
  if (q.isError) return <ListError error={q.error} onRetry={() => void q.refetch()} />;
  return <NumbersFields key={JSON.stringify(q.data.numbers)} {...q.data} />;
}

function NumbersFields({
  numbers,
  ordinary,
}: {
  numbers: NumbersSettings;
  ordinary: {
    vobiz: string | null;
    plivo: string | null;
    sarvam: string | null;
    sarvamConnectionId: string | null;
  };
}) {
  const [n, setN] = useState({
    vobiz140: numbers.vobiz140 ?? "",
    plivo140: numbers.plivo140 ?? "",
    sarvam140: numbers.sarvam140 ?? "",
    sarvam140ConnectionId: numbers.sarvam140ConnectionId ?? "",
    caps: numbers.caps,
  });
  const save = useSave();
  const rows = [
    { key: "vobiz", name: "Vobiz", ordinary: ordinary.vobiz, field: "vobiz140" },
    { key: "plivo", name: "Plivo", ordinary: ordinary.plivo, field: "plivo140" },
    { key: "sarvam", name: "Sarvam", ordinary: ordinary.sarvam, field: "sarvam140" },
  ] as const;
  return (
    <form
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void save.run(
          () =>
            callsApi.setNumbers({
              vobiz140: clean(n.vobiz140),
              plivo140: clean(n.plivo140),
              sarvam140: clean(n.sarvam140),
              sarvam140ConnectionId: n.sarvam140ConnectionId.trim() || null,
              caps: n.caps,
            }),
          "Numbers saved",
        );
      }}
      noValidate
    >
      <Card
        title="Numbers"
        description="Service calls always use the ordinary number. Promotional calls use the 140-series number, or the ordinary number while an admin allows it in Settings → Compliance."
      >
        {save.error ? <InlineAlert>{save.error}</InlineAlert> : null}
        <Table>
          <TableCaption>Calling numbers by provider</TableCaption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Provider</TableHead>
              <TableHead>Ordinary number</TableHead>
              <TableHead>140-series number</TableHead>
              <TableHead>Promotional calls a day</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.key}>
                <TableCell className="font-medium text-text">{r.name}</TableCell>
                <TableCell>
                  {r.ordinary ? (
                    <span className="font-mono text-13">{formatPhone(r.ordinary)}</span>
                  ) : (
                    <span className="text-13 text-text-muted">Not set on the server</span>
                  )}
                  {r.key === "sarvam" && ordinary.sarvamConnectionId ? (
                    <span className="block text-xs text-text-muted">
                      Connection {ordinary.sarvamConnectionId}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell>
                  <label htmlFor={`num-${r.key}-140`} className="sr-only">
                    {r.name} 140-series number
                  </label>
                  <Input
                    id={`num-${r.key}-140`}
                    type="tel"
                    placeholder="+91140XXXXXXX"
                    value={n[r.field]}
                    onChange={(e) => setN({ ...n, [r.field]: e.target.value })}
                    className="h-8 w-44 font-mono"
                  />
                  {r.key === "sarvam" ? (
                    <>
                      <label htmlFor="num-sarvam-connection" className="sr-only">
                        Sarvam 140 connection ID
                      </label>
                      <Input
                        id="num-sarvam-connection"
                        placeholder="Connection ID"
                        value={n.sarvam140ConnectionId}
                        onChange={(e) => setN({ ...n, sarvam140ConnectionId: e.target.value })}
                        className="mt-2 h-8 w-44"
                      />
                    </>
                  ) : null}
                </TableCell>
                <TableCell>
                  <label htmlFor={`num-${r.key}-cap`} className="sr-only">
                    {r.name} promotional calls a day
                  </label>
                  <Input
                    id={`num-${r.key}-cap`}
                    type="number"
                    min={0}
                    max={2000}
                    value={n.caps[r.key]}
                    onChange={(e) =>
                      setN({ ...n, caps: { ...n.caps, [r.key]: Number(e.target.value) } })
                    }
                    className="h-8 w-24"
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="text-13 text-text-muted">
          140-series numbers start with +91140 and are checked against the provider account. A
          Sarvam 140 number comes through a Plivo or SIP connection. Promotional calls stop on an
          ordinary number at its daily limit, and pause until the next day after 30 attempts with
          fewer than 5% connected. Service calls continue.
        </p>
        <div className="flex items-center justify-end border-t border-border pt-4">
          <Button type="submit" disabled={save.pending}>
            {save.pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
            Save numbers
          </Button>
        </div>
      </Card>
    </form>
  );
}

export function CallSettingsView() {
  const types = useCallTypes();
  const recording = useRecordingSettings();
  const dialer = useDialerSettings();
  const failed = [types, recording, dialer].find((q) => q.isError);
  const qc = useQueryClient();
  return (
    <>
      <PageHeader
        title="Calls and dialer"
        description="Call types, recording rules and notice, retention, agent mobiles and the dialer."
      />
      {failed ? (
        <ListError
          error={failed.error}
          onRetry={() => void qc.invalidateQueries({ queryKey: callsKeys.types })}
        />
      ) : !types.data || !recording.data || !dialer.data ? (
        <ListSkeleton label="Loading call settings" rows={6} />
      ) : (
        <div className="flex max-w-4xl flex-col gap-6">
          <FreshSessionNotice className="" />
          <FreshSessionFields>
            <CallTypes types={types.data.callTypes} />
            <RecordingForm initial={recording.data.recording} />
            <DialerForm
              initial={dialer.data.dialer}
              vobiz={dialer.data.vobiz}
              callerId={
                dialer.data.provider === "plivo" ? dialer.data.plivo.callerId : dialer.data.callerId
              }
              has140={
                dialer.data.provider === "plivo" ? dialer.data.plivo.has140 : dialer.data.has140
              }
              provider={dialer.data.provider}
              plivo={dialer.data.plivo}
              inboundConfigured={dialer.data.inboundConfigured}
            />
            <NumbersForm />
            <AgentPhones />
          </FreshSessionFields>
        </div>
      )}
    </>
  );
}
