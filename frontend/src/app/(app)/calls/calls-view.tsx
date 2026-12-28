"use client";

import {
  MANUAL_CALL_LABEL,
  aiCallOutcomeLabels,
  callViewLabels,
  callViews,
  can,
  languageLabels,
  leadStageLabels,
  leadStages,
  teamCallOutcomeLabels,
  teamCallStatusLabels,
  type AiCallOutcome,
  type Language,
  type TeamCallOutcome,
  type TeamCallStatus,
} from "@leadbase/shared";
import {
  Badge,
  Button,
  EmptyState,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SegmentedControl,
  SegmentedItem,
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
import { Bot, Download, Headphones, Phone, PhoneIncoming, Search } from "lucide-react";
import Link from "next/link";
import { Fragment, useRef, useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { DeleteRecordingDialog, formatDuration } from "@/components/calls";
import { FilterMenu, SavedViews, downloadFromApi } from "@/components/crm";
import { ListError, ListSkeleton } from "@/components/list-states";
import {
  ColumnPicker,
  ListSortTrigger,
  ListToolbar,
  Pager,
  countSet,
  useHiddenColumns,
} from "@/components/list-tools";
import { toastError } from "@/lib/admin-api";
import { useCampaigns } from "@/lib/ai-calls-api";
import { API_URL } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { callsApi, useCallLog, useCallTypes, type CallLogRow } from "@/lib/calls-api";
import { useAgents, useTags } from "@/lib/crm-api";
import { formatDate, formatDateTime, formatPhone } from "@/lib/format";
import { useListKeys } from "@/lib/list-keys";
import { useMediaQuery } from "@/lib/use-media";
import { useUrlState } from "@/lib/url-state";

/** Filters shown in the bar; the rest sit behind More filters. Sort is not counted as a filter. */
const mainKeys = ["from", "to", "channel", "outcome"] as const;
const moreKeys = [
  "direction",
  "callType",
  "agent",
  "campaign",
  "stage",
  "minDuration",
  "recorded",
  "status",
  "manual",
  "language",
  "tag",
] as const;

// Calls and recordings (MASTER-PLAN §10, §12): every AI and team call with the §12 filters,
// built-in views, saved views and CSV export, all in the URL. The player plays a 5-minute link
// fetched after a permission check (every playback audited), at 1×/1.5×/2×, with transcript
// jump, download (permission), Keep, and early delete (admin).

const outcomeOptions = [
  ...Object.entries(teamCallOutcomeLabels).map(([value, label]) => ({ value, label })),
  ...Object.entries(aiCallOutcomeLabels)
    .filter(([v]) => !(v in teamCallOutcomeLabels))
    .map(([value, label]) => ({ value, label: `AI: ${label}` })),
];

const columns = [
  { id: "type", label: "Call type" },
  { id: "agent", label: "Agent" },
  { id: "outcome", label: "Outcome" },
  { id: "duration", label: "Duration" },
  { id: "recording", label: "Recording" },
  { id: "language", label: "Language" },
] as const;

const builtIn = callViews.map((v) => ({ name: callViewLabels[v], query: `view=${v}` }));

function outcomeLabel(c: CallLogRow) {
  if (!c.outcome) return null;
  return c.channel === "ai"
    ? (aiCallOutcomeLabels[c.outcome as AiCallOutcome] ?? c.outcome)
    : (teamCallOutcomeLabels[c.outcome as TeamCallOutcome] ?? c.outcome);
}

function statusLabel(c: CallLogRow) {
  if (c.channel === "human") return teamCallStatusLabels[c.status as TeamCallStatus] ?? c.status;
  return (
    { connected: "Connected", no_answer: "No answer", busy: "Busy", failed: "Failed" }[c.status] ??
    c.status
  );
}

/** The player for one call: its segments, speed, transcript, download, Keep and delete. */
function Player({ call }: { call: CallLogRow }) {
  const me = useMe().data;
  const qc = useQueryClient();
  const audio = useRef<HTMLAudioElement>(null);
  const [src, setSrc] = useState<{ id: string; url: string } | null>(null);
  const [rate, setRate] = useState(1);
  const [deleting, setDeleting] = useState<string | null>(null);
  const canListen = me ? can(me.permissions, "recordings.listen") : false;
  const canDownload = me ? can(me.permissions, "recordings.download") : false;
  const canDelete = me ? can(me.permissions, "recordings.delete") : false;
  const canReview = me ? can(me.permissions, "calls.read", "team") : false;
  const refresh = () => qc.invalidateQueries({ queryKey: ["call-log"] });

  async function play(segmentId: string) {
    try {
      const link = await callsApi.link(segmentId, "play");
      const url = link.url.startsWith("/") ? `${API_URL}${link.url}` : link.url;
      setSrc({ id: segmentId, url });
      // The element exists after the state change renders.
      setTimeout(() => {
        if (!audio.current) return;
        audio.current.playbackRate = rate;
        void audio.current.play().catch(() => undefined);
      }, 0);
    } catch (err) {
      toastError(err);
    }
  }

  async function download(segmentId: string) {
    try {
      const link = await callsApi.link(segmentId, "download");
      if (link.url.startsWith("/"))
        await downloadFromApi(`${API_URL}${link.url}`, `call-${call.id}.mp3`);
      else window.location.assign(link.url);
      toast.success("Download started. It is recorded in the audit log.");
    } catch (err) {
      toastError(err);
    }
  }

  async function keep(segmentId: string, on: boolean) {
    try {
      await callsApi.setKeep(segmentId, on);
      await refresh();
      toast.success(on ? "Marked Keep: retention will not delete it." : "Keep removed.");
    } catch (err) {
      toastError(err);
    }
  }

  function jump(i: number, total: number) {
    // Transcripts have no timestamps; jump to the line's share of the recording.
    const a = audio.current;
    if (!a || !Number.isFinite(a.duration)) return;
    a.currentTime = (a.duration * i) / Math.max(total, 1);
    void a.play().catch(() => undefined);
  }

  return (
    <div className="flex flex-col gap-3 rounded-input bg-subtle p-4">
      {call.summary ? <p className="text-13 text-text">{call.summary}</p> : null}
      {call.notes ? <p className="text-13 text-text-muted">Notes: {call.notes}</p> : null}
      {call.manual ? (
        <p className="text-13 text-text-muted">
          {MANUAL_CALL_LABEL}: the agent called from their own phone.
        </p>
      ) : call.segments.length === 0 ? (
        <p className="text-13 text-text-muted">
          {call.pendingRecording
            ? "The recording is being saved. It appears here within a few minutes."
            : "No recording for this call."}
        </p>
      ) : !canListen ? (
        <p className="text-13 text-text-muted">
          You don&apos;t have permission to listen to recordings.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {call.segments.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => void play(s.id)}>
                <Headphones aria-hidden />
                Play{call.segments.length > 1 ? ` part ${String(s.segmentNo)}` : ""}
              </Button>
              <span className="font-mono text-13 text-text-muted">
                {formatDuration(s.durationSec)}
              </span>
              {canDownload ? (
                <Button variant="ghost" size="sm" onClick={() => void download(s.id)}>
                  <Download aria-hidden />
                  Download
                </Button>
              ) : null}
              <Button variant="ghost" size="sm" onClick={() => void keep(s.id, !s.keep)}>
                {s.keep ? "Unmark Keep" : "Mark Keep"}
              </Button>
              <span className="text-xs text-text-muted">
                {s.keep
                  ? "Kept"
                  : s.deleteAfter
                    ? `Deleted automatically ${formatDate(s.deleteAfter)}`
                    : ""}
              </span>
              {canDelete ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-danger"
                  onClick={() => setDeleting(s.id)}
                >
                  Delete
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {src ? (
        <div className="flex flex-wrap items-center gap-3">
          <audio
            ref={audio}
            controls
            src={src.url}
            className="h-9 min-w-64 flex-1"
            aria-label={`Recording of the call on ${formatDateTime(call.createdAt)}`}
          />
          <SegmentedControl label="Playback speed" className="w-fit">
            {[1, 1.5, 2].map((r) => (
              <SegmentedItem
                key={r}
                active={rate === r}
                onClick={() => {
                  setRate(r);
                  if (audio.current) audio.current.playbackRate = r;
                }}
              >
                {String(r)}×
              </SegmentedItem>
            ))}
          </SegmentedControl>
        </div>
      ) : null}
      {call.transcript?.length ? (
        <ol className="flex max-h-72 flex-col gap-1 overflow-y-auto">
          {call.transcript.map((t, i) => (
            <li key={i}>
              <button
                type="button"
                disabled={!src}
                onClick={() => jump(i, call.transcript?.length ?? 1)}
                className="w-full rounded-input px-2 py-1 text-left text-13 hover:bg-surface disabled:cursor-default disabled:hover:bg-transparent"
              >
                <span className="font-medium text-text">
                  {t.role === "agent" ? "Assistant" : "Customer"}:
                </span>{" "}
                <span className="text-text">{t.text}</span>
              </button>
            </li>
          ))}
        </ol>
      ) : null}
      {canReview &&
      call.channel === "human" &&
      !call.reviewedAt &&
      call.callType === "Lead call" ? (
        <div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() =>
              void callsApi
                .markReviewed(call.id)
                .then(refresh)
                .then(() => toast.success("Marked reviewed"))
                .catch(toastError)
            }
          >
            Mark reviewed
          </Button>
        </div>
      ) : null}
      <DeleteRecordingDialog
        open={deleting !== null}
        onOpenChange={(v) => !v && setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          try {
            await callsApi.deleteRecording(deleting);
            if (src?.id === deleting) setSrc(null);
            setDeleting(null);
            await refresh();
            toast.success("Recording deleted");
          } catch (err) {
            toastError(err);
          }
        }}
      />
    </div>
  );
}

/** Phone layout: person, time, outcome and recording state together, with the player inline. */
function CallsMobileList({
  rows,
  open,
  onToggle,
  visible,
}: {
  rows: CallLogRow[];
  open: string | null;
  onToggle: (id: string) => void;
  visible: (id: string) => boolean;
}) {
  return (
    <ul aria-label="Calls" className="divide-y divide-border">
      {rows.map((c) => {
        const name = c.contact?.name ?? formatPhone(c.e164);
        return (
          <li key={c.id} className="px-4 py-3">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 shrink-0">
                {c.channel === "ai" ? (
                  <Bot aria-label="AI call" className="size-4 text-info" />
                ) : c.direction === "inbound" ? (
                  <PhoneIncoming aria-label="Inbound call" className="size-4 text-text-muted" />
                ) : (
                  <Phone aria-label="Team call" className="size-4 text-text-muted" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  aria-expanded={open === c.id}
                  onClick={() => onToggle(c.id)}
                  className="block w-full text-left"
                >
                  <span className="block break-words text-sm font-semibold text-text">{name}</span>
                  <span className="mt-0.5 block text-13 text-text-muted">
                    {formatDateTime(c.startedAt ?? c.createdAt)} ·{" "}
                    {c.channel === "ai" ? "AI assistant" : (c.agent?.name ?? "—")}
                  </span>
                </button>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-13">
                  <span className="text-text">{outcomeLabel(c) ?? statusLabel(c)}</span>
                  {visible("duration") ? (
                    <span className="font-mono tabular-nums text-text-muted">
                      {formatDuration(c.durationSec)}
                    </span>
                  ) : null}
                  {visible("language") && c.language ? (
                    <span>{languageLabels[c.language as Language] ?? c.language}</span>
                  ) : null}
                  {visible("recording") ? (
                    c.manual ? (
                      <Badge>{MANUAL_CALL_LABEL}</Badge>
                    ) : c.segments.length ? (
                      <Badge tone="success">
                        Recorded{c.segments.some((s) => s.keep) ? " · Kept" : ""}
                      </Badge>
                    ) : c.pendingRecording ? (
                      <Badge tone="warning">Saving</Badge>
                    ) : (
                      <span className="text-text-muted">No recording</span>
                    )
                  ) : null}
                </div>
              </div>
            </div>
            {open === c.id ? (
              <div className="mt-3 border-t border-border pt-3">
                <Player call={c} />
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function CallsView() {
  const url = useUrlState();
  const me = useMe().data;
  const log = useCallLog(url.query);
  const agents = useAgents();
  const types = useCallTypes();
  const tags = useTags();
  const campaigns = useCampaigns();
  const cols = useHiddenColumns("leadbase.calls.columns");
  const wideList = useMediaQuery("(min-width: 640px)");
  const [open, setOpen] = useState<string | null>(url.get("call") || null);
  const q = url.get("q");
  const [search, setSearch] = useState(q);
  const [seenQ, setSeenQ] = useState(q);
  if (seenQ !== q) {
    setSeenQ(q);
    setSearch(q);
  }
  useListKeys();
  const page = Number(url.get("page") || "1");
  const rows = log.data?.calls ?? [];
  const total = log.data?.total ?? 0;
  const filtered = url.query.replace(/(^|&)(sort|page|call)=[^&]*/g, "").length > 0;
  const canExport = me ? can(me.permissions, "data.export") : false;
  const canCampaigns = me ? can(me.permissions, "ai_calls.manage") : false;

  function onSearch(e: FormEvent) {
    e.preventDefault();
    url.set({ q: search.trim() || null });
  }

  async function onExport() {
    try {
      await downloadFromApi(
        `${API_URL}/api/call-log/export${url.query ? `?${url.query}` : ""}`,
        "calls.csv",
      );
      toast.success("Export downloaded. It is recorded in the audit log.");
    } catch (err) {
      toastError(err);
    }
  }

  const pick = (key: string, label: string, options: { value: string; label: string }[]) => (
    <Select
      value={url.get(key) || "any"}
      onValueChange={(v) => url.set({ [key]: v === "any" ? null : v })}
    >
      <SelectTrigger className="h-8 w-auto min-w-32 max-w-64" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="any">Any {label.toLowerCase()}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <>
      <PageHeader
        title="Call history"
        description="Team and AI calls. Recording playback is logged."
        actions={
          canExport ? (
            <Button variant="secondary" onClick={() => void onExport()}>
              <Download aria-hidden />
              Export CSV
            </Button>
          ) : undefined
        }
      />
      <ListToolbar
        search={
          <form role="search" onSubmit={onSearch}>
            <label htmlFor="calls-search" className="sr-only">
              Search transcripts
            </label>
            <div className="relative">
              <Search
                aria-hidden
                className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-muted"
              />
              <Input
                id="calls-search"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search transcripts…"
                className="h-9 w-full pl-9 lg:max-w-sm"
              />
            </div>
          </form>
        }
        filters={
          <>
            <label className="flex items-center gap-1.5 text-13 text-text-muted">
              From
              <Input
                type="date"
                aria-label="From date"
                value={url.get("from")}
                onChange={(e) => url.set({ from: e.target.value || null })}
                className="h-8 w-36"
              />
            </label>
            <label className="flex items-center gap-1.5 text-13 text-text-muted">
              To
              <Input
                type="date"
                aria-label="To date"
                value={url.get("to")}
                onChange={(e) => url.set({ to: e.target.value || null })}
                className="h-8 w-36"
              />
            </label>
            {pick("channel", "Channel", [
              { value: "human", label: "Team" },
              { value: "ai", label: "AI" },
            ])}
            <FilterMenu
              label="Outcome"
              options={outcomeOptions}
              selected={url.list("outcome")}
              onChange={(v) => url.set({ outcome: v })}
            />
          </>
        }
        more={
          <>
            {pick("direction", "Direction", [
              { value: "outbound", label: "Outbound" },
              { value: "inbound", label: "Inbound" },
            ])}
            {pick(
              "callType",
              "Call type",
              (types.data?.callTypes ?? []).map((t) => ({ value: t.name, label: t.name })),
            )}
            {pick(
              "agent",
              "Agent",
              (agents.data?.agents ?? []).map((a) => ({ value: a.id, label: a.name })),
            )}
            {canCampaigns
              ? pick(
                  "campaign",
                  "Campaign",
                  (campaigns.data?.campaigns ?? []).map((c) => ({ value: c.id, label: c.name })),
                )
              : null}
            <FilterMenu
              label="Lead stage"
              options={leadStages.map((s) => ({ value: s, label: leadStageLabels[s] }))}
              selected={url.list("stage")}
              onChange={(v) => url.set({ stage: v })}
            />
            {pick("minDuration", "Duration", [
              { value: "60", label: "Over 1 minute" },
              { value: "300", label: "Over 5 minutes" },
              { value: "900", label: "Over 15 minutes" },
            ])}
            {pick("recorded", "Recording", [
              { value: "yes", label: "Recorded" },
              { value: "no", label: "Not recorded" },
            ])}
            {/* Team performance links here by status (5 Dec 2026), Declined and DND included. */}
            {pick(
              "status",
              "Call result",
              (
                [
                  "completed",
                  "no_answer",
                  "busy",
                  "declined",
                  "dnd_blocked",
                  "failed",
                  "missed",
                ] as const
              ).map((v) => ({ value: v, label: teamCallStatusLabels[v] })),
            )}
            {pick("manual", "Manual calls", [
              { value: "yes", label: "Manual only" },
              { value: "no", label: "Dialer only" },
            ])}
            {pick(
              "language",
              "Language",
              (["en", "hi", "kn", "ta", "te"] as Language[]).map((l) => ({
                value: l,
                label: languageLabels[l],
              })),
            )}
            {tags.data?.tags.length
              ? pick(
                  "tag",
                  "Tag",
                  tags.data.tags.map((t) => ({ value: t.id, label: t.name })),
                )
              : null}
          </>
        }
        sort={
          <Select
            value={url.get("sort") || "-createdAt"}
            onValueChange={(v) => url.set({ sort: v === "-createdAt" ? null : v })}
          >
            <ListSortTrigger />
            <SelectContent>
              <SelectItem value="-createdAt">Newest first</SelectItem>
              <SelectItem value="createdAt">Oldest first</SelectItem>
              <SelectItem value="-durationSec">Longest first</SelectItem>
              <SelectItem value="durationSec">Shortest first</SelectItem>
            </SelectContent>
          </Select>
        }
        moreCount={countSet(url, moreKeys)}
        filterCount={countSet(url, [...mainKeys, ...moreKeys])}
        clear={
          filtered ? (
            <Button variant="ghost" size="sm" onClick={() => url.replaceAll("")}>
              Clear filters
            </Button>
          ) : null
        }
        end={
          <>
            <SavedViews
              module="calls"
              query={url.query}
              onApply={url.replaceAll}
              builtIn={builtIn}
            />
            <ColumnPicker
              columns={
                wideList
                  ? columns
                  : columns.filter(
                      (c) => c.id === "duration" || c.id === "recording" || c.id === "language",
                    )
              }
              isVisible={cols.isVisible}
              onToggle={cols.toggle}
            />
          </>
        }
      />

      {log.isPending ? (
        <ListSkeleton label="Loading calls" rows={6} />
      ) : log.isError ? (
        <ListError error={log.error} onRetry={() => void log.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={Phone}
          title={filtered ? "No calls match these filters" : "No calls yet"}
          description={
            filtered
              ? "Try removing a filter or choosing another view."
              : "Team calls from the dialer and AI campaign calls appear here."
          }
        />
      ) : (
        <TableCard
          title="Call log"
          description={`${total} ${total === 1 ? "call" : "calls"} in this view`}
          className="mt-1"
          footer={
            <Pager
              page={page}
              pageSize={log.data?.pageSize ?? 25}
              total={total}
              onPage={(p) => url.set({ page: String(p) }, { keepPage: true })}
            />
          }
        >
          {wideList ? (
            <Table framed={false}>
              <TableCaption>Calls</TableCaption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead pin="lead">When</TableHead>
                  <TableHead>Contact</TableHead>
                  {columns
                    .filter((c) => cols.isVisible(c.id))
                    .map((c) => (
                      <TableHead key={c.id}>{c.label}</TableHead>
                    ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((c) => (
                  <Fragment key={c.id}>
                    <TableRow>
                      <TableCell pin="lead">
                        <button
                          type="button"
                          data-row-link
                          aria-expanded={open === c.id}
                          onClick={() => setOpen(open === c.id ? null : c.id)}
                          className="flex items-center gap-2 text-left font-medium text-text hover:text-primary"
                        >
                          {c.channel === "ai" ? (
                            <Bot aria-label="AI call" className="size-4 text-info" />
                          ) : c.direction === "inbound" ? (
                            <PhoneIncoming
                              aria-label="Inbound call"
                              className="size-4 text-text-muted"
                            />
                          ) : (
                            <Phone aria-label="Team call" className="size-4 text-text-muted" />
                          )}
                          {formatDateTime(c.startedAt ?? c.createdAt)}
                        </button>
                      </TableCell>
                      <TableCell>
                        {c.lead ? (
                          <Link
                            href={`/leads/detail/?id=${c.lead.id}`}
                            className="text-text hover:text-primary hover:underline"
                          >
                            {c.contact?.name ?? formatPhone(c.e164)}
                          </Link>
                        ) : (
                          (c.contact?.name ?? (
                            <span className="font-mono">{formatPhone(c.e164)}</span>
                          ))
                        )}
                      </TableCell>
                      {cols.isVisible("type") ? (
                        <TableCell>
                          {c.channel === "ai"
                            ? (c.campaign?.name ?? "AI call")
                            : (c.callType ?? "—")}
                        </TableCell>
                      ) : null}
                      {cols.isVisible("agent") ? (
                        <TableCell>
                          {c.channel === "ai" ? "AI assistant" : (c.agent?.name ?? "—")}
                        </TableCell>
                      ) : null}
                      {cols.isVisible("outcome") ? (
                        <TableCell>
                          {outcomeLabel(c) ?? (
                            <span className="text-text-muted">{statusLabel(c)}</span>
                          )}
                        </TableCell>
                      ) : null}
                      {cols.isVisible("duration") ? (
                        <TableCell className="font-mono tabular-nums">
                          {formatDuration(c.durationSec)}
                        </TableCell>
                      ) : null}
                      {cols.isVisible("recording") ? (
                        <TableCell>
                          {c.manual ? (
                            <Badge>{MANUAL_CALL_LABEL}</Badge>
                          ) : c.segments.length ? (
                            <Badge tone="success">
                              Recorded{c.segments.some((s) => s.keep) ? " · Kept" : ""}
                            </Badge>
                          ) : c.pendingRecording ? (
                            <Badge tone="warning">Saving</Badge>
                          ) : (
                            <span className="text-text-muted">None</span>
                          )}
                        </TableCell>
                      ) : null}
                      {cols.isVisible("language") ? (
                        <TableCell>
                          {c.language
                            ? (languageLabels[c.language as Language] ?? c.language)
                            : "—"}
                        </TableCell>
                      ) : null}
                    </TableRow>
                    {open === c.id ? (
                      <TableRow className="hover:bg-transparent">
                        <TableCell
                          colSpan={2 + columns.filter((col) => cols.isVisible(col.id)).length}
                          className="whitespace-normal"
                        >
                          <Player call={c} />
                        </TableCell>
                      </TableRow>
                    ) : null}
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          ) : (
            <CallsMobileList
              rows={rows}
              open={open}
              onToggle={(id) => setOpen(open === id ? null : id)}
              visible={cols.isVisible}
            />
          )}
        </TableCard>
      )}
    </>
  );
}
