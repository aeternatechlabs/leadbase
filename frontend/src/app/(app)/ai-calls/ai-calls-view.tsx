"use client";

import {
  aiCallOutcomeLabels,
  callRejectionLabels,
  campaignStatusLabels,
  memberStatusLabels,
  type CampaignStatus,
} from "@leadbase/shared";
import {
  Badge,
  BudgetMeter,
  Button,
  Card,
  CardHeader,
  CardTitle,
  Collapse,
  EmptyState,
  Field,
  Input,
  Table,
  TableBody,
  TableCaption,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import {
  ChartNoAxesCombined,
  FileUp,
  Loader2,
  PhoneCall,
  Plus,
  Rocket,
  Wallet,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { FileDrop } from "@/components/file-drop";
import { InlineAlert } from "@/components/inline-alert";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import {
  callApi,
  callKeys,
  useCampaign,
  useCampaigns,
  type CampaignDetail,
  type SarvamBudget,
} from "@/lib/ai-calls-api";
import { formatDateTime, formatPhone } from "@/lib/format";
import { useMediaQuery } from "@/lib/use-media";

/** XLSX is sent as base64, so the limit leaves room under the API's 3 MB body cap. */
const MAX_BYTES = 1_400_000;

function StatusBadge({ status }: { status: CampaignStatus }) {
  const tone =
    status === "running"
      ? "info"
      : status === "ended"
        ? "success"
        : status === "failed"
          ? "danger"
          : "neutral";
  return <Badge tone={tone}>{campaignStatusLabels[status]}</Badge>;
}

async function readFile(f: File): Promise<string> {
  if (/\.xlsx$/i.test(f.name)) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000)
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  return f.text();
}

/** Upload a call list, check every row, then launch (MASTER-PLAN §11.3 steps 1–3). */
function NewCampaign({ onPrepared }: { onPrepared: (c: CampaignDetail) => void }) {
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<{ name?: string; file?: string }>({});
  const [pending, setPending] = useState(false);

  function onFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0] ?? null;
    if (f && f.size > MAX_BYTES) {
      setError({ file: "The file is too large. Split it into parts of 1,000 rows." });
      return setFile(null);
    }
    setError({});
    setFile(f);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next: typeof error = {};
    if (!name.trim()) next.name = "Give the campaign a name.";
    if (!file) next.file = "Choose a CSV or XLSX file.";
    setError(next);
    if (Object.keys(next).length || !file) return;
    setPending(true);
    try {
      const res = await callApi.prepareUpload(name.trim(), file.name, await readFile(file));
      onPrepared(res.campaign);
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="flex max-w-3xl flex-col gap-4 rounded-card border border-border bg-surface p-5 shadow-xs"
      aria-labelledby="new-campaign"
      noValidate
    >
      <h2 id="new-campaign" className="text-base font-semibold text-text">
        New AI call campaign
      </h2>
      <Field id="campaign-name" label="Name" error={error.name}>
        <Input
          id="campaign-name"
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={error.name ? true : undefined}
        />
      </Field>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="call-list" className="text-13 font-medium text-text">
          Call list
        </label>
        <FileDrop
          id="call-list"
          accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={onFile}
          fileName={file?.name}
          hint="CSV or XLSX, up to 1,000 rows"
          invalid={Boolean(error.file)}
          describedBy={error.file ? "call-list-error" : "call-list-hint"}
        />
        {error.file ? (
          <p id="call-list-error" role="alert" className="text-13 text-danger">
            {error.file}
          </p>
        ) : (
          <p id="call-list-hint" className="text-13 text-text-muted">
            CSV or XLSX with a Phone column; Name and Language (English, Hindi, Kannada) are
            optional. Up to 1,000 rows. You can also select leads on the Leads page.
          </p>
        )}
      </div>
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : <FileUp aria-hidden />}
          Check the list
        </Button>
      </div>
    </form>
  );
}

/** Every row of a campaign's call list, with the phone layout below 640 px. */
function CallListTable({ campaign }: { campaign: CampaignDetail }) {
  const wideList = useMediaQuery("(min-width: 640px)");
  const c = campaign;
  const callsByMember = new Map<string, CampaignDetail["calls"][number]>();
  for (const call of c.calls)
    if (call.memberId && !callsByMember.has(call.memberId)) callsByMember.set(call.memberId, call);
  return (
    <TableCard title="Call list" description={c.name}>
      {wideList ? (
        <Table framed={false}>
          <TableCaption>Every row in the list, with its result</TableCaption>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-16">Row</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Number</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Duration</TableHead>
              <TableHead>Result</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {c.members.map((m) => {
              const call = callsByMember.get(m.id);
              return (
                <TableRow key={m.id}>
                  <TableCell className="tabular-nums">{m.rowNumber}</TableCell>
                  <TableCell>
                    {m.leadId ? (
                      <Link
                        href={`/leads/detail/?id=${m.leadId}`}
                        className="text-primary hover:underline"
                      >
                        {m.name || "Lead"}
                      </Link>
                    ) : (
                      m.name || "—"
                    )}
                  </TableCell>
                  <TableCell className="font-mono text-13">
                    {m.e164 ? formatPhone(m.e164) : m.rawPhone || "—"}
                  </TableCell>
                  <TableCell>
                    {m.status === "rejected" ? (
                      <Badge tone="danger">Rejected</Badge>
                    ) : (
                      <Badge tone={m.status === "done" ? "success" : "neutral"}>
                        {memberStatusLabels[m.status]}
                      </Badge>
                    )}
                    {m.attempts > 0 ? (
                      <span className="ml-2 text-xs text-text-muted">
                        {m.attempts} {m.attempts === 1 ? "attempt" : "attempts"}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {call?.durationSec == null ? "?" : `${call.durationSec} s`}
                  </TableCell>
                  <TableCell className="min-w-64 max-w-md whitespace-normal text-13">
                    <MemberResult member={m} call={call} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      ) : (
        <ul aria-label="Call list" className="divide-y divide-border">
          {c.members.map((m) => {
            const call = callsByMember.get(m.id);
            return (
              <li key={m.id} className="px-4 py-3 text-13">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <span className="min-w-0 break-words font-medium text-text">
                    <span className="mr-1.5 tabular-nums text-text-muted">{m.rowNumber}.</span>
                    {m.leadId ? (
                      <Link
                        href={`/leads/detail/?id=${m.leadId}`}
                        className="text-primary hover:underline"
                      >
                        {m.name || "Lead"}
                      </Link>
                    ) : (
                      m.name || "—"
                    )}
                  </span>
                  {m.status === "rejected" ? (
                    <Badge tone="danger">Rejected</Badge>
                  ) : (
                    <Badge tone={m.status === "done" ? "success" : "neutral"}>
                      {memberStatusLabels[m.status]}
                    </Badge>
                  )}
                </div>
                <p className="mt-1 font-mono text-text-muted">
                  {m.e164 ? formatPhone(m.e164) : m.rawPhone || "—"}
                </p>
                {m.attempts > 0 ? (
                  <p className="mt-1 text-text-muted">
                    {m.attempts} {m.attempts === 1 ? "attempt" : "attempts"}
                  </p>
                ) : null}
                <div className="mt-1">
                  <MemberResult member={m} call={call} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </TableCard>
  );
}

function MemberResult({
  member: m,
  call,
}: {
  member: CampaignDetail["members"][number];
  call: CampaignDetail["calls"][number] | undefined;
}) {
  return (
    <>
      {m.warning ? <span className="block text-text-muted">{m.warning}</span> : null}
      {m.providerRejection ? (
        <span className="text-danger">{m.providerRejection}</span>
      ) : m.rejectionReason ? (
        <span className="text-danger">{callRejectionLabels[m.rejectionReason]}</span>
      ) : call?.outcome ? (
        <>
          <span className="font-medium text-text">{aiCallOutcomeLabels[call.outcome]}</span>
          {call.summary ? <span className="block text-text-muted">{call.summary}</span> : null}
        </>
      ) : m.nextAttemptAt ? (
        <span className="text-text-muted">
          No answer. Next try {formatDateTime(m.nextAttemptAt)}
        </span>
      ) : m.outcome ? (
        <span className="text-text-muted">
          {m.outcome === "unreachable_ai" ? "Unreachable (AI)" : m.outcome.replace(/_/g, " ")}
        </span>
      ) : (
        <span className="text-text-muted">—</span>
      )}
    </>
  );
}

const campaignProgress = [
  { label: "Done", statuses: ["done"], color: "var(--lb-primary)" },
  { label: "Waiting for retry", statuses: ["retry_wait"], color: "var(--lb-chart-3)" },
  { label: "Queued or ready", statuses: ["queued", "accepted"], color: "var(--lb-chart-2)" },
  { label: "Failed", statuses: ["failed"], color: "var(--lb-danger)" },
  { label: "Not dialled", statuses: ["not_dialled"], color: "var(--lb-chart-3)" },
  { label: "Rejected", statuses: ["rejected"], color: "var(--lb-border-control)" },
];

function CampaignProgress({ members }: { members: CampaignDetail["members"] }) {
  const counts = campaignProgress.map((step) => ({
    ...step,
    count: members.filter((member) => step.statuses.includes(member.status)).length,
  }));
  return (
    <Card aria-labelledby="campaign-progress-title">
      <CardHeader className="justify-between">
        <CardTitle id="campaign-progress-title" className="flex items-center gap-2">
          <ChartNoAxesCombined aria-hidden className="size-5 text-primary" />
          Call list progress
        </CardTitle>
        <span className="text-sm text-text-muted">
          {members.length.toLocaleString("en-IN")} rows
        </span>
      </CardHeader>
      <div className="px-5 pb-5">
        <div aria-hidden className="flex h-3 gap-px overflow-hidden rounded-full bg-muted">
          {counts
            .filter((step) => step.count > 0)
            .map((step) => (
              <div
                key={step.label}
                className="motion-safe:transition-[flex-grow] motion-safe:duration-200"
                style={{ flexGrow: step.count, flexBasis: 0, backgroundColor: step.color }}
              />
            ))}
        </div>
        <dl className="mt-4 grid gap-x-5 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
          {counts.map((step) => (
            <div key={step.label} className="flex items-center justify-between gap-3 text-sm">
              <dt className="flex items-center gap-2 text-text-muted">
                <span
                  aria-hidden
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: step.color }}
                />
                {step.label}
              </dt>
              <dd className="font-semibold tabular-nums">{step.count.toLocaleString("en-IN")}</dd>
            </div>
          ))}
        </dl>
      </div>
    </Card>
  );
}

function SpendMeter({ budget }: { budget: SarvamBudget }) {
  const currency = new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: budget.currency || "INR",
  });
  return (
    <Card className="mb-5">
      <CardHeader className="justify-between">
        <CardTitle className="flex items-center gap-2">
          <Wallet aria-hidden className="size-5 text-primary" /> Today&apos;s Sarvam spend
        </CardTitle>
        <p className="text-sm tabular-nums text-text-muted">
          <strong className="text-text">{currency.format(budget.spent)}</strong> of{" "}
          {currency.format(budget.cap)}
        </p>
      </CardHeader>
      {budget.cap > 0 ? (
        <div className="px-5 pb-5">
          <BudgetMeter label="Daily Sarvam budget used" spent={budget.spent} cap={budget.cap} />
        </div>
      ) : null}
    </Card>
  );
}

/** One campaign: the validation report, launch, and results as they arrive. */
function CampaignView({ id }: { id: string }) {
  const qc = useQueryClient();
  const { data, isPending, isError, error, refetch } = useCampaign(id);
  const [busy, setBusy] = useState(false);
  if (isPending) return <ListSkeleton label="Loading the campaign" rows={6} />;
  if (isError) return <ListError error={error} onRetry={() => void refetch()} />;
  const c = data.campaign;
  const accepted = c.members.filter((m) => m.status !== "rejected").length;

  async function act(kind: "launch" | "cancel") {
    setBusy(true);
    try {
      if (kind === "launch") await callApi.launch(c.id);
      else await callApi.cancel(c.id);
      await qc.invalidateQueries({ queryKey: ["ai-calls"] });
      toast.success(kind === "launch" ? "Campaign queued for launch." : "Campaign cancelled");
    } catch (err) {
      toastError(err);
      await qc.invalidateQueries({ queryKey: callKeys.campaign(c.id) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="campaign-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="campaign-title" className="text-lg font-semibold text-text">
          {c.name}
        </h2>
        <StatusBadge status={c.status} />
        {c.testOnly ? <Badge tone="warning">Test numbers only</Badge> : null}
        <div className="ml-auto flex gap-2">
          {c.status === "draft" && accepted > 0 ? (
            <Button onClick={() => void act("launch")} disabled={busy}>
              {busy ? <Loader2 aria-hidden className="animate-spin" /> : <Rocket aria-hidden />}
              Call {accepted} {accepted === 1 ? "number" : "numbers"}
            </Button>
          ) : null}
          {["running", "failed", "launch_pending"].includes(c.status) ? (
            <Button variant="secondary" onClick={() => void act("cancel")} disabled={busy}>
              <XCircle aria-hidden />
              Cancel campaign
            </Button>
          ) : null}
        </div>
      </div>
      {c.error ? <InlineAlert>{c.error}</InlineAlert> : null}
      {c.status === "running" && c.calls.length === 0 && c.launchedAt ? (
        <InlineAlert tone="info">
          Launched {formatDateTime(c.launchedAt)}. Sarvam starts a campaign about 3 minutes after it
          is created, so the first call rings shortly after that. Results appear here as each call
          ends.
        </InlineAlert>
      ) : null}
      <p className="text-sm text-text" role="status">
        {c.callList?.rowCount ?? c.members.length} rows: {accepted} can be called,{" "}
        {c.members.length - accepted} rejected.
      </p>
      {c.members.length > 0 && c.status !== "draft" ? (
        <CampaignProgress members={c.members} />
      ) : null}
      {c.summary.attempted ? (
        <Card>
          <CardHeader>
            <CardTitle>Campaign summary</CardTitle>
          </CardHeader>
          <dl className="grid grid-cols-2 gap-3 px-5 pb-5 text-sm sm:grid-cols-4">
            {Object.entries({
              Rows: c.summary.rows,
              Attempts: c.summary.attempted,
              Connected: c.summary.connected,
              "No answer": c.summary.noAnswer,
              Busy: c.summary.busy,
              Failed: c.summary.failed,
              "Total minutes": c.summary.totalMinutes.toFixed(2),
              "Average minutes": c.summary.averageMinutes.toFixed(2),
              "Cost (INR)": c.summary.costInr.toFixed(2),
              ...Object.fromEntries(
                Object.entries(c.summary.outcomes).map(([key, count]) => [
                  aiCallOutcomeLabels[key as keyof typeof aiCallOutcomeLabels] ?? key,
                  count,
                ]),
              ),
            }).map(([label, value]) => (
              <div key={label}>
                <dt className="text-text-muted">{label}</dt>
                <dd className="font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>
      ) : null}
      <CallListTable campaign={c} />
    </section>
  );
}

function CampaignCallLog({ id }: { id: string }) {
  const { data, isPending, isError, error, refetch } = useCampaign(id);
  if (isPending) return <ListSkeleton label="Loading the call log" rows={6} />;
  if (isError) return <ListError error={error} onRetry={() => void refetch()} />;
  return <CallListTable campaign={data.campaign} />;
}

export function AiCallsView() {
  const qc = useQueryClient();
  const params = useSearchParams();
  const [openId, setOpenId] = useState<string | null>(params.get("id"));
  const [tab, setTab] = useState<"campaigns" | "log">(
    params.get("tab") === "log" ? "log" : "campaigns",
  );
  // Campaign creation stays on demand: the upload form opens from a button.
  const [creating, setCreating] = useState(false);
  const wideList = useMediaQuery("(min-width: 640px)");
  const { data, isPending, isError, error, refetch } = useCampaigns();

  return (
    <>
      <PageHeader
        title="AI call campaigns"
        description="Sarvam calls people who asked for a callback, and records the outcome on the lead."
        actions={
          <Button
            variant={creating ? "secondary" : "primary"}
            aria-expanded={creating}
            aria-controls="new-campaign-panel"
            onClick={() => {
              setTab("campaigns");
              setCreating((v) => !v);
            }}
          >
            {creating ? <XCircle aria-hidden /> : <Plus aria-hidden />}
            {creating ? "Close" : "New campaign"}
          </Button>
        }
      />
      {data && !data.sarvam ? (
        <InlineAlert className="mb-4">
          Sarvam is not connected on this server. Add its keys in backend/.env.
        </InlineAlert>
      ) : null}
      {data?.sarvam ? <SpendMeter budget={data.budget} /> : null}
      <div role="tablist" aria-label="AI calls" className="mb-4 flex gap-1 border-b border-border">
        {(
          [
            ["campaigns", "Campaigns"],
            ["log", "Call log"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            id={`ai-tab-${key}`}
            type="button"
            role="tab"
            aria-selected={tab === key}
            aria-controls={`ai-panel-${key}`}
            onClick={() => setTab(key)}
            className={
              tab === key
                ? "-mb-px min-h-11 border-b-2 border-primary px-3 text-sm font-medium text-primary"
                : "-mb-px min-h-11 border-b-2 border-transparent px-3 text-sm font-medium text-text-muted hover:text-text"
            }
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "campaigns" ? (
        <div
          id="ai-panel-campaigns"
          role="tabpanel"
          aria-labelledby="ai-tab-campaigns"
          className="flex flex-col gap-6"
        >
          <Collapse open={creating} id="new-campaign-panel" className={creating ? "" : "-mb-6"}>
            <div>
              <NewCampaign
                key={openId ?? "new"}
                onPrepared={(c) => {
                  void qc.invalidateQueries({ queryKey: callKeys.campaigns });
                  setOpenId(c.id);
                  setCreating(false);
                }}
              />
            </div>
          </Collapse>
          {openId ? <CampaignView id={openId} /> : null}
          <section aria-labelledby="campaigns-title" className="flex flex-col gap-3">
            <h2 id="campaigns-title" className="sr-only">
              Campaigns
            </h2>
            {isPending ? (
              <ListSkeleton label="Loading campaigns" />
            ) : isError ? (
              <ListError error={error} onRetry={() => void refetch()} />
            ) : data.campaigns.length === 0 ? (
              <EmptyState
                icon={PhoneCall}
                title="No AI call campaigns yet"
                description="Use New campaign to upload a call list and check it."
              />
            ) : (
              <TableCard
                title="Campaigns"
                description="Every AI call list, newest first"
                labelledBy="campaigns-title"
              >
                {wideList ? (
                  <Table framed={false}>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead>Campaign</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Rows</TableHead>
                        <TableHead>Calls</TableHead>
                        <TableHead>Created</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {data.campaigns.map((c) => (
                        <TableRow key={c.id}>
                          <TableCell>
                            <button
                              type="button"
                              onClick={() => setOpenId(c.id)}
                              className="text-left text-primary hover:underline"
                            >
                              {c.name}
                            </button>
                          </TableCell>
                          <TableCell>
                            <StatusBadge status={c.status} />
                          </TableCell>
                          <TableCell className="tabular-nums">
                            {c.accepted} of {c.rows} accepted
                          </TableCell>
                          <TableCell className="tabular-nums">{c.calls}</TableCell>
                          <TableCell className="text-13 text-text-muted">
                            {formatDateTime(c.createdAt)}
                            {c.createdBy ? ` · ${c.createdBy.name}` : ""}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                ) : (
                  <ul aria-label="Campaigns" className="divide-y divide-border">
                    {data.campaigns.map((c) => (
                      <li key={c.id} className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setOpenId(c.id)}
                          className="block w-full break-words text-left text-sm font-semibold text-primary hover:underline"
                        >
                          {c.name}
                        </button>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-13 text-text-muted">
                          <StatusBadge status={c.status} />
                          <span className="tabular-nums">
                            {c.accepted} of {c.rows} accepted
                          </span>
                          <span className="tabular-nums">
                            {c.calls} {c.calls === 1 ? "call" : "calls"}
                          </span>
                        </div>
                        <p className="mt-1 text-13 text-text-muted">
                          {formatDateTime(c.createdAt)}
                          {c.createdBy ? ` · ${c.createdBy.name}` : ""}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </TableCard>
            )}
          </section>
        </div>
      ) : (
        <div
          id="ai-panel-log"
          role="tabpanel"
          aria-labelledby="ai-tab-log"
          className="flex flex-col gap-4"
        >
          {openId ? (
            <CampaignCallLog id={openId} />
          ) : (
            <EmptyState
              icon={PhoneCall}
              title="No campaign selected"
              description="Choose a campaign on the Campaigns tab to see its call log. For every team and AI call with recordings, open Call history."
            />
          )}
          <p className="text-13 text-text-muted">
            <Link href="/calls/?channel=ai" className="font-medium text-primary hover:underline">
              Open Call history for all AI calls, with recordings
            </Link>
          </p>
        </div>
      )}
    </>
  );
}
