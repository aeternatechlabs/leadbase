"use client";
import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Input, SettingsCard, toast } from "@leadbase/ui";
import { states, districtsByState, type Industry, type StateTarget } from "@leadbase/shared";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { api } from "@/lib/api";
import { toastError } from "@/lib/admin-api";

const path = "/api/settings/cold-email";
const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const defaults = {
  postalAddress: "",
  startMinute: 600,
  endMinute: 1080,
  weekdays: [1, 2, 3, 4, 5, 6],
  monthlyBudgetUsd: 10,
  namedAllowed: false,
};
const mailbox = {
  address: "",
  senderName: "",
  smtpHost: "",
  smtpPort: 465,
  imapHost: "",
  imapPort: 993,
  passwordVariable: "COLD_EMAIL_PASSWORD_1",
  dailyCap: 30,
  monthlyCostUsd: 2.5,
  pausedReason: null as string | null,
};
type Box = typeof mailbox & { id?: string; configured?: boolean; startedAt?: string };
type Campaign = {
  id?: string;
  name: string;
  businessLineId: string;
  targets: StateTarget[];
  industryIds: string[];
  dailyNew: number;
  subject: string;
  steps: { day: number; body: string }[];
  status: string;
};
type Model = {
  config: typeof defaults | null;
  admin: boolean;
  boxes: Box[];
  campaigns: Campaign[];
  lines: { id: string; name: string; industries: Industry[] }[];
  usage: { usedUsd: number; limitUsd: number };
};
const field = "grid min-w-0 gap-1.5 text-14 font-medium";
const control =
  "block min-h-10 w-full min-w-0 rounded-md border border-border bg-surface px-3 py-2 text-14 text-text";
const grid = "grid gap-4 sm:grid-cols-2";
const time = (n: number) =>
  String(Math.floor(n / 60)).padStart(2, "0") + ":" + String(n % 60).padStart(2, "0");
function Fields({ values }: { values: Record<string, [string, string | number]> }) {
  return (
    <div className={grid}>
      {Object.entries(values).map(([key, [label, value]]) => (
        <label key={key} className={field}>
          {label}
          <Input
            required
            name={key}
            defaultValue={value}
            type={typeof value === "number" ? "number" : "text"}
            min={0}
            step={key.endsWith("Usd") ? 0.01 : 1}
          />
        </label>
      ))}
    </div>
  );
}
function CampaignForm({
  initial,
  lines,
  save,
}: {
  initial: Campaign;
  lines: Model["lines"];
  save: (body: unknown, part: string) => Promise<boolean>;
}) {
  const [campaign, set] = useState(initial);
  const line = lines.find((l) => l.id === campaign.businessLineId);

  const [busy, setBusy] = useState(false);
  const update = (data: Partial<Campaign>) => set({ ...campaign, ...data });
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const status = submitter?.getAttribute("value") ?? campaign.status;
    const edited = { ...campaign, status };
    setBusy(true);
    const ok = await save(edited, "/campaigns");
    if (ok) set(edited);
    setBusy(false);
  }
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-4">
      <div className={grid}>
        <label className={field}>
          Campaign name
          <Input
            required
            value={campaign.name}
            onChange={(e) => update({ name: e.target.value })}
          />
        </label>
        <label className={field}>
          Business line
          <select
            className={control}
            required
            disabled={campaign.status !== "draft"}
            value={campaign.businessLineId}
            onChange={(e) => update({ businessLineId: e.target.value, industryIds: [] })}
          >
            <option value="">Choose a line</option>
            {lines.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label className={field}>
          New businesses per day
          <Input
            type="number"
            required
            min="0"
            max="500"
            value={campaign.dailyNew}
            onChange={(e) => update({ dailyNew: e.target.valueAsNumber })}
          />
        </label>
        <label className={field}>
          Add state
          <select
            className={control}
            value=""
            onChange={(e) => {
              const code = e.target.value as StateTarget["code"];
              if (code) update({ targets: [...campaign.targets, { code, districts: [] }] });
            }}
          >
            <option value="">All India unless selected</option>
            {Object.entries(states)
              .filter(([key]) => !campaign.targets.some((t) => t.code === key))
              .map(([key, value]) => (
                <option key={key} value={key}>
                  {value}
                </option>
              ))}
          </select>
        </label>
      </div>
      {campaign.targets.map((t) => (
        <div key={t.code} className="space-y-2">
          <label className={field}>
            {states[t.code]} districts · leave empty for the whole state
            <select
              className={control}
              multiple
              value={t.districts}
              onChange={(e) => {
                const districts = Array.from(e.target.selectedOptions, (o) => o.value);
                update({
                  targets: campaign.targets.map((x) => (x === t ? { ...x, districts } : x)),
                });
              }}
            >
              {districtsByState[t.code]?.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </label>
          <Button
            variant="secondary"
            type="button"
            onClick={() => update({ targets: campaign.targets.filter((x) => x !== t) })}
          >
            Remove {states[t.code]}
          </Button>
        </div>
      ))}
      {line && (
        <fieldset>
          <legend className="text-14 font-medium">
            Industries · leave empty for the entire catalogue
          </legend>
          <div className="flex flex-wrap gap-3">
            {line.industries.map((i) => (
              <label key={i.id}>
                <input
                  type="checkbox"
                  checked={campaign.industryIds.includes(i.id)}
                  onChange={(e) =>
                    update({
                      industryIds: e.target.checked
                        ? [...campaign.industryIds, i.id]
                        : campaign.industryIds.filter((k) => k !== i.id),
                    })
                  }
                />{" "}
                {i.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <label className={field}>
        Subject
        <Input
          required
          value={campaign.subject}
          onChange={(e) => update({ subject: e.target.value })}
        />
      </label>
      <p className="text-14 text-text-muted">
        Plain text only. Use{" "}
        {"{{greeting}}, {{business_name}}, {{category}}, {{city}}, {{sender_first_name}}"}.
        {" {{greeting}} adds the full greeting based on the recipient."}
        The sender, postal address and opt-out text are added automatically.
      </p>
      {campaign.steps.map((step, index) => (
        <fieldset key={index} className="space-y-2">
          <legend className={field}>{index ? "Follow-up " + index : "First message"}</legend>
          {index > 0 && (
            <label className={field}>
              Days after the previous email
              <Input
                required
                type="number"
                min={1}
                max={14}
                value={step.day - campaign.steps[index - 1]!.day}
                onChange={(e) => {
                  const shift = campaign.steps[index - 1]!.day + e.target.valueAsNumber - step.day;
                  update({
                    steps: campaign.steps.map((s, j) =>
                      j >= index ? { ...s, day: s.day + shift } : s,
                    ),
                  });
                }}
              />
            </label>
          )}
          <label className={field}>
            Message on day {step.day}
            <textarea
              className={control}
              rows={4}
              required
              value={step.body}
              onChange={(e) =>
                update({
                  steps: campaign.steps.map((s) =>
                    s === step ? { ...s, body: e.target.value } : s,
                  ),
                })
              }
            />
          </label>
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-2">
        {campaign.steps.length < 3 && (
          <Button
            type="button"
            variant="secondary"
            onClick={() =>
              update({
                steps: [...campaign.steps, { day: campaign.steps.at(-1)!.day + 3, body: "" }],
              })
            }
          >
            Add follow-up
          </Button>
        )}
        {campaign.steps.length > 1 && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => update({ steps: campaign.steps.slice(0, -1) })}
          >
            Remove last step
          </Button>
        )}
        <Button type="submit" name="status" value={campaign.status} disabled={busy}>
          {campaign.status === "draft" ? "Save draft" : "Save changes"}
        </Button>
        {campaign.id && (
          <Button
            type="submit"
            variant="secondary"
            name="status"
            value={campaign.status === "active" ? "paused" : "active"}
            disabled={busy}
          >
            {campaign.status === "active" ? "Pause" : "Activate"}
          </Button>
        )}
      </div>
    </form>
  );
}
export function ColdEmail() {
  const query = useQuery({ queryKey: ["cold-email"], queryFn: () => api<Model>(path) });
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [boxId, setBoxId] = useState("");
  if (query.isPending) return <ListSkeleton label="Loading cold email" />;
  if (query.isError) return <ListError error={query.error} onRetry={() => void query.refetch()} />;
  const { config, admin, boxes, campaigns, lines, usage } = query.data;
  const setup = config ?? defaults;
  const box = boxes.find((b) => b.id === boxId) ?? mailbox;
  const currentCampaign =
    selected === null ? campaigns[0] : campaigns.find((c) => c.id === selected);
  const campaign = currentCampaign ?? {
    name: "",
    businessLineId: "",
    subject: "",
    steps: [0, 3, 8].map((day) => ({ day, body: "" })),
    dailyNew: 10,
    status: "draft",
    targets: [],
    industryIds: [],
  };
  async function save(body: unknown, part = "") {
    setSaving(true);
    try {
      const result = await api<{ id: string }>(path + part, { method: "PUT", body });
      await query.refetch();
      toast.success("Saved");
      if (part === "/campaigns") setSelected(result.id);
      if (part === "/mailboxes") setBoxId(result.id);
      return true;
    } catch (e) {
      toastError(e);
      return false;
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <PageHeader
        title="Cold email"
        description="Plan plain-text sequences for businesses with their own website."
      />
      <div className="flex min-w-0 max-w-3xl flex-col gap-5">
        <SettingsCard
          title="Sending and sourcing"
          bodyClassName="p-4 sm:p-5"
          description={
            "IST · Working holidays excluded · $" +
            usage.usedUsd.toFixed(2) +
            " of $" +
            usage.limitUsd.toFixed(2) +
            " reserved or spent on Apify this month."
          }
        >
          <form
            key={JSON.stringify(setup)}
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const minutes = (key: string) =>
                Number(f.get(key)?.toString().slice(0, 2)) * 60 +
                Number(f.get(key)?.toString().slice(3));
              void save({
                postalAddress: f.get("postalAddress"),
                monthlyBudgetUsd: Number(f.get("monthlyBudgetUsd")),
                namedAllowed: f.has("namedAllowed"),
                startMinute: minutes("start"),
                endMinute: minutes("end"),
                weekdays: f.getAll("weekday").map(Number),
              });
            }}
          >
            <fieldset disabled={!admin} className="min-w-0 space-y-4">
              <Fields
                values={{
                  postalAddress: ["Company postal address", setup.postalAddress],
                  monthlyBudgetUsd: ["Monthly sourcing budget (USD)", setup.monthlyBudgetUsd],
                }}
              />
              <div className={grid}>
                <label className={field}>
                  Start (IST)
                  <Input type="time" required name="start" defaultValue={time(setup.startMinute)} />
                </label>
                <label className={field}>
                  End (IST)
                  <Input type="time" required name="end" defaultValue={time(setup.endMinute)} />
                </label>
              </div>
              <fieldset>
                <legend className={field}>Sending days</legend>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                  {days.map((day, i) => (
                    <label key={day} className="inline-flex min-h-8 items-center gap-2">
                      <input
                        type="checkbox"
                        name="weekday"
                        value={i}
                        defaultChecked={setup.weekdays.includes(i)}
                      />
                      {day}
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="flex min-h-8 items-center gap-2">
                <input type="checkbox" name="namedAllowed" defaultChecked={setup.namedAllowed} />
                Keep allowing named addresses from 13 May 2027 (lawyer approved)
              </label>
              {admin && (
                <Button type="submit" disabled={saving}>
                  Save settings
                </Button>
              )}
            </fieldset>
          </form>
        </SettingsCard>
        <SettingsCard
          title="Mailboxes"
          bodyClassName="space-y-3 p-4 sm:p-5"
          description="Sending starts at 5 emails a day and increases by 5 each week up to the cap."
        >
          {boxes.map((b) => (
            <p className="break-words text-14" key={b.id}>
              {b.address} · {b.pausedReason ?? (b.configured ? "Active" : "Waiting for password")} ·
              ${b.monthlyCostUsd} USD/month
            </p>
          ))}
          {admin && (
            <details>
              <summary className="cursor-pointer font-medium">Configure mailbox</summary>
              <label className={field + " mt-3"}>
                Mailbox
                <select
                  className={control}
                  value={boxId}
                  onChange={(e) => setBoxId(e.target.value)}
                >
                  <option value="">Add mailbox</option>
                  {boxes.map((b) => (
                    <option value={b.id} key={b.id}>
                      {b.address}
                    </option>
                  ))}
                </select>
              </label>
              <form
                key={boxId}
                className="mt-4 space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void save(
                    {
                      ...Object.fromEntries(f),
                      id: boxId || undefined,
                      smtpPort: Number(f.get("smtpPort")),
                      imapPort: Number(f.get("imapPort")),
                      dailyCap: Number(f.get("dailyCap")),
                      monthlyCostUsd: Number(f.get("monthlyCostUsd")),
                      pausedReason: f.get("pausedReason") || null,
                    },
                    "/mailboxes",
                  );
                }}
              >
                <Fields
                  values={{
                    address: ["Mailbox address", box.address],
                    senderName: ["Sender’s full name", box.senderName],
                    smtpHost: ["SMTP host", box.smtpHost],
                    smtpPort: ["SMTP port (465 or 587)", box.smtpPort],
                    imapHost: ["IMAP host", box.imapHost],
                    imapPort: ["IMAP port (993 or 143)", box.imapPort],
                    passwordVariable: ["Server variable name", box.passwordVariable],
                    dailyCap: ["Daily cap (5–50)", box.dailyCap],
                    monthlyCostUsd: ["Monthly cost (USD)", box.monthlyCostUsd],
                  }}
                />
                <label className={field}>
                  Pause reason · clear to resume
                  <Input name="pausedReason" defaultValue={box.pausedReason ?? ""} />
                </label>
                <Button type="submit" disabled={saving}>
                  Save mailbox
                </Button>
              </form>
            </details>
          )}
        </SettingsCard>
        <SettingsCard
          title="Campaigns"
          bodyClassName="space-y-5 p-4 sm:p-5"
          description="Follow-ups take priority. Each address gets one sequence."
        >
          <label className={field}>
            Campaign
            <select
              className={control}
              value={currentCampaign?.id ?? ""}
              onChange={(e) => setSelected(e.target.value)}
            >
              <option value="">New draft</option>
              {campaigns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.status}
                </option>
              ))}
            </select>
          </label>
          <CampaignForm
            key={(currentCampaign?.id ?? "new") + campaign.status}
            lines={lines}
            initial={campaign}
            save={save}
          />
        </SettingsCard>
      </div>
    </>
  );
}
