import {
  answeredAttempt,
  callReadWhere,
  historicalLine,
  reportAttempts,
  reportCallRange,
} from "../sourcing/metrics.js";
import type { Prisma, PrismaClient } from "@leadbase/db";
import { MANUAL_CALL_LABEL, can, callViews, leadStages } from "@leadbase/shared";
import { z } from "zod";
import type { ObjectStore } from "../../integrations/r2.js";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { toCsv } from "../../lib/csv.js";
import { AppError, notFound } from "../../lib/errors.js";
import type { Logger } from "../../lib/logger.js";
import { contactOwnerWhere, requireScope } from "../access/scope.js";
import type { AuthContext } from "../auth/types.js";
import type { SettingsService } from "../settings/service.js";
import { istDay } from "../whatsapp/rules.js";

// Calls and recordings (MASTER-PLAN §10, §12): every AI and team call in one list, with the §12
// filters and built-in views, the player (presigned 5-minute URLs after a permission check, every
// playback and download audited, §3.4), Keep, early delete (admin) and the nightly retention job.

const DAY_MS = 24 * 60 * 60 * 1000;
/** Playback and download links last 5 minutes (§20 Phase 5). */
export const PLAYBACK_URL_SECONDS = 5 * 60;

const list = (s: z.ZodString) =>
  s
    .transform((v) =>
      v
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean),
    )
    .optional();

export const callQuerySchema = z.object({
  view: z.enum(callViews).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  channel: z.enum(["ai", "human"]).optional(),
  direction: z.enum(["outbound", "inbound"]).optional(),
  callType: z.string().max(80).optional(),
  agent: z.string().max(64).optional(),
  campaign: z.string().max(64).optional(),
  outcome: list(z.string().max(400)),
  stage: list(z.string().max(400)),
  minDuration: z.coerce.number().int().min(0).max(86_400).optional(),
  maxDuration: z.coerce.number().int().min(0).max(86_400).optional(),
  recorded: z.enum(["yes", "no"]).optional(),
  /** Someone answered (4 Dec 2026), so Team performance's Connected opens exactly its calls */
  connected: z.enum(["yes", "no"]).optional(),
  /** Calls to prospects only, as Team performance counts them */
  prospects: z.enum(["yes"]).optional(),
  metric: z.enum(["attempts"]).optional(),
  /**
   * The call's status (5 Dec 2026): Team performance counts No answer, Busy, Declined and DND
   * blocked by status, so its links filter by status, and a DND-blocked call has no outcome.
   */
  status: list(z.string().max(400)),
  /** "Manual, not recorded" calls only */
  manual: z.enum(["yes", "no"]).optional(),
  /** Calls to prospects of one business line */
  line: z.string().max(64).optional(),
  language: z.string().max(8).optional(),
  tag: z.string().max(64).optional(),
  /** Transcript text search (§12) */
  q: z.string().trim().max(200).optional(),
  sort: z.enum(["-createdAt", "createdAt", "-durationSec", "durationSec"]).default("-createdAt"),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type CallQuery = z.infer<typeof callQuerySchema>;

/** The start of an IST calendar day as a UTC instant. */
function istStart(day: string): Date {
  return new Date(`${day}T00:00:00+05:30`);
}

export function createRecordingService(
  prisma: PrismaClient,
  deps: { settings: SettingsService; store: ObjectStore; logger: Logger },
) {
  const { settings, store, logger } = deps;

  /** Calls the user may see (§8.2 calls.read): their own calls, plus contacts in their scope. */
  const scopeWhere = callReadWhere;

  async function filters(
    auth: AuthContext,
    q: CallQuery,
    now: Date,
  ): Promise<Prisma.CallWhereInput> {
    // A Manual call the agent has not saved yet is not a call until its outcome is saved.
    const and: Prisma.CallWhereInput[] = [scopeWhere(auth), { status: { not: "manual_pending" } }];
    if (q.view === "mine_today")
      and.push({ agentId: auth.user.id, createdAt: { gte: istStart(istDay(now)) } });
    if (q.view === "unreviewed_lead_calls")
      and.push({
        channel: "human",
        callType: "Lead call",
        reviewedAt: null,
        answeredAt: { not: null },
      });
    if (q.view === "failed_ai")
      and.push({ channel: "ai", status: { in: ["no_answer", "busy", "failed"] } });
    if (q.view === "over_5_min") and.push({ durationSec: { gt: 300 } });
    // OUTREACH-BLUEPRINT §2.2: promotional calls made from ordinary numbers.
    if (q.view === "promotional_ordinary")
      and.push({ channel: "human", purpose: "promotional", numberSeries: "ordinary" });
    const range = {
      ...(q.from ? { gte: istStart(q.from) } : {}),
      ...(q.to ? { lt: new Date(istStart(q.to).getTime() + DAY_MS) } : {}),
    };
    if (q.metric === "attempts") {
      and.push(reportAttempts);
      if (q.from || q.to) and.push(reportCallRange(range));
    } else if (q.from || q.to) {
      and.push({ createdAt: range });
    }
    if (q.channel) and.push({ channel: q.channel });
    if (q.direction) and.push({ direction: q.direction });
    if (q.callType) and.push({ callType: q.callType });
    if (q.agent) and.push({ agentId: q.agent === "me" ? auth.user.id : q.agent });
    if (q.campaign) and.push({ campaignId: q.campaign });
    if (q.outcome?.length) and.push({ outcome: { in: q.outcome } });
    if (q.stage?.length)
      and.push({
        lead: {
          stage: { in: q.stage.filter((s) => (leadStages as readonly string[]).includes(s)) },
        },
      });
    if (q.minDuration !== undefined) and.push({ durationSec: { gte: q.minDuration } });
    if (q.maxDuration !== undefined) and.push({ durationSec: { lte: q.maxDuration } });
    if (q.recorded === "yes") and.push({ recordings: { some: { status: "stored" } } });
    if (q.recorded === "no") and.push({ recordings: { none: { status: "stored" } } });
    if (q.connected === "yes") and.push(answeredAttempt);
    if (q.connected === "no") and.push({ NOT: answeredAttempt });
    if (q.prospects === "yes") and.push({ prospectId: { not: null } });
    if (q.status?.length) and.push({ status: { in: q.status } });
    if (q.manual === "yes") and.push({ manual: true });
    if (q.manual === "no") and.push({ manual: false });
    if (q.line && !q.metric) and.push({ prospect: { businessLineId: q.line } });
    if (q.language) and.push({ language: q.language });
    if (q.tag) and.push({ contact: { tags: { some: { tagId: q.tag } } } });
    if (q.q) and.push({ transcript: { text: { contains: q.q, mode: "insensitive" } } });
    if (q.line && q.metric === "attempts") {
      const rows = await prisma.call.findMany({
        where: { AND: and, prospectId: { not: null } },
        select: { id: true, prospectId: true, startedAt: true, createdAt: true },
      });
      const lineAt = await historicalLine(prisma, [
        ...new Set(rows.flatMap((row) => (row.prospectId ? [row.prospectId] : []))),
      ]);
      and.push({
        id: {
          in: rows
            .filter(
              (row) =>
                row.prospectId && lineAt(row.prospectId, row.startedAt ?? row.createdAt) === q.line,
            )
            .map((row) => row.id),
        },
      });
    }
    return { AND: and };
  }

  const include = {
    agent: { select: { id: true, name: true } },
    contact: { select: { id: true, name: true } },
    lead: { select: { id: true, stage: true } },
    campaign: { select: { id: true, name: true } },
    recordings: {
      orderBy: { segmentNo: "asc" },
      select: {
        id: true,
        segmentNo: true,
        status: true,
        durationSec: true,
        keep: true,
        deleteAfter: true,
      },
    },
    transcript: { select: { turns: true } },
  } satisfies Prisma.CallInclude;

  type Row = Prisma.CallGetPayload<{ include: typeof include }>;

  /** Whether AI recordings are shown at all ("Store AI call recordings", §11.3 step 8). */
  function visibleSegments(row: Row, storeAi: boolean) {
    if (row.channel === "ai" && !storeAi) return [];
    return row.recordings.filter((r) => r.status === "stored");
  }

  function serialize(row: Row, storeAi: boolean) {
    const segments = visibleSegments(row, storeAi);
    return {
      id: row.id,
      channel: row.channel,
      direction: row.direction,
      callType: row.callType,
      status: row.status,
      outcome: row.outcome,
      summary: row.summary,
      notes: row.notes,
      language: row.language,
      e164: row.e164,
      durationSec: row.durationSec,
      startedAt: row.startedAt,
      createdAt: row.createdAt,
      agent: row.agent,
      contact: row.contact,
      lead: row.lead,
      campaign: row.campaign,
      recordingDecision: row.recordingDecision,
      reviewedAt: row.reviewedAt,
      /** Phase 8A.1: "Manual, not recorded" (§11.5 step 11) */
      manual: row.manual,
      segments: segments.map((s) => ({
        id: s.id,
        segmentNo: s.segmentNo,
        durationSec: s.durationSec,
        keep: s.keep,
        deleteAfter: s.deleteAfter,
      })),
      pendingRecording: row.recordings.some(
        (r) => r.status === "pending" || r.status === "recording",
      ),
      transcript: (row.transcript?.turns as { role: string; text: string }[] | undefined) ?? null,
    };
  }

  /** A stored segment the user may listen to, with its call (§8.2 recordings.listen scope). */
  async function segmentFor(auth: AuthContext, segmentId: string) {
    const scope = requireScope(auth, "recordings.listen");
    const seg = await prisma.callRecording.findUnique({
      where: { id: segmentId },
      include: {
        file: true,
        call: { select: { id: true, channel: true, agentId: true, contactId: true } },
      },
    });
    if (!seg || seg.status !== "stored" || !seg.file) throw notFound("Recording");
    if (seg.call.channel === "ai" && !(await settings.aiCalls()).storeRecordings)
      throw notFound("Recording");
    if (scope !== "all" && seg.call.agentId !== auth.user.id) {
      const visible = await prisma.contact.count({
        where: { id: seg.call.contactId ?? "", ...contactOwnerWhere(auth, scope) },
      });
      if (!visible) throw notFound("Recording");
    }
    return seg;
  }

  async function deleteSegment(
    db: Prisma.TransactionClient | PrismaClient,
    seg: { id: string; fileId: string | null; file: { key: string } | null },
    reason: "retention" | "admin",
  ) {
    if (seg.file) await store.remove(seg.file.key);
    await db.callRecording.update({
      where: { id: seg.id },
      data: { status: "deleted", fileId: null, deletedAt: new Date(), deletedReason: reason },
    });
    if (seg.fileId) await db.file.delete({ where: { id: seg.fileId } }).catch(() => undefined);
  }

  return {
    async list(auth: AuthContext, q: CallQuery, now = new Date()) {
      const where = await filters(auth, q, now);
      const field = q.sort.replace(/^-/, "");
      const dir: "asc" | "desc" = q.sort.startsWith("-") ? "desc" : "asc";
      const [rows, total, rules] = await Promise.all([
        prisma.call.findMany({
          where,
          include,
          // Duration is null on calls that never connected; createdAt is never null.
          orderBy:
            field === "durationSec"
              ? [{ durationSec: { sort: dir, nulls: "last" } }, { createdAt: "desc" }]
              : [{ createdAt: dir }],
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        prisma.call.count({ where }),
        settings.aiCalls(),
      ]);
      const calls = [];
      for (const r of rows) calls.push(serialize(r, rules.storeRecordings));
      return { calls, total, page: q.page, pageSize: q.pageSize };
    },

    async get(auth: AuthContext, id: string) {
      const row = await prisma.call.findFirst({ where: { id, ...scopeWhere(auth) }, include });
      if (!row) throw notFound("Call");
      return serialize(row, (await settings.aiCalls()).storeRecordings);
    },

    /** CSV export (§12): needs data.export, covers only calls in scope, and is audited. */
    async exportCsv(auth: AuthContext, q: CallQuery, meta: AuditMeta) {
      if (!can(auth.permissions, "data.export"))
        throw new AppError("forbidden", "You do not have permission to export data.");
      const rows = await prisma.call.findMany({
        where: await filters(auth, q, new Date()),
        include,
        orderBy: { createdAt: "desc" },
        take: 5000,
      });
      await writeAudit(prisma, {
        ...meta,
        action: "call.exported",
        entity: "call",
        after: { rows: rows.length, filters: q },
      });
      return toCsv([
        [
          "Date",
          "Channel",
          "Direction",
          "Call type",
          "Campaign",
          "Agent",
          "Contact",
          "Number",
          "Status",
          "Outcome",
          "Duration (s)",
          "Cost (INR)",
          "Recorded",
          "Language",
        ],
        ...rows.map((r) => [
          r.createdAt.toISOString(),
          r.channel === "ai" ? "AI" : "Team",
          r.direction,
          r.callType ?? "",
          r.campaign?.name ?? "",
          r.agent?.name ?? "",
          r.contact?.name ?? "",
          r.e164,
          r.status,
          r.outcome ?? "",
          String(r.durationSec ?? ""),
          r.channel === "ai" ? (r.costMicroInr / 1_000_000).toFixed(2) : "",
          r.manual
            ? MANUAL_CALL_LABEL
            : r.recordings.some((s) => s.status === "stored")
              ? "yes"
              : "no",
          r.language ?? "",
        ]),
      ]);
    },

    /**
     * A 5-minute presigned URL for one segment, after the permission check; audited as a
     * playback or a download (§3.4). Download also needs recordings.download.
     */
    async link(auth: AuthContext, segmentId: string, kind: "play" | "download", meta: AuditMeta) {
      if (kind === "download" && !can(auth.permissions, "recordings.download"))
        throw new AppError("forbidden", "You do not have permission to download recordings.");
      const seg = await segmentFor(auth, segmentId);
      const file = seg.file;
      if (!file) throw notFound("Recording");
      const ext = file.mime === "audio/wav" ? "wav" : "mp3";
      const url = await store.presign(
        file.key,
        PLAYBACK_URL_SECONDS,
        kind === "download" ? `call-${seg.call.id}-${String(seg.segmentNo)}.${ext}` : undefined,
      );
      await writeAudit(prisma, {
        ...meta,
        action: kind === "download" ? "recording.downloaded" : "recording.played",
        entity: "call",
        entityId: seg.call.id,
        after: { segment: seg.segmentNo },
      });
      // The in-memory store (tests, no R2 keys) has no URLs; the API streams the bytes instead.
      return {
        url: url ?? `/api/recordings/${seg.id}/stream?kind=${kind}`,
        expiresInSec: PLAYBACK_URL_SECONDS,
        mime: file.mime,
      };
    },

    /** Streams a segment when there is no presigned URL. Same check and audit as link(). */
    async bytes(auth: AuthContext, segmentId: string) {
      const seg = await segmentFor(auth, segmentId);
      if (!seg.file) throw notFound("Recording");
      return { bytes: await store.get(seg.file.key), mime: seg.file.mime, callId: seg.call.id };
    },

    /** Mark Keep: excluded from retention until unmarked (§3.4). */
    async setKeep(auth: AuthContext, segmentId: string, keep: boolean, meta: AuditMeta) {
      const seg = await segmentFor(auth, segmentId);
      const retention = (await settings.recording()).retentionDays;
      await prisma.$transaction(async (tx) => {
        await tx.callRecording.update({
          where: { id: seg.id },
          data: {
            keep,
            deleteAfter: keep
              ? null
              : new Date(Math.max(Date.now(), seg.createdAt.getTime() + retention * DAY_MS)),
          },
        });
        await writeAudit(tx, {
          ...meta,
          action: keep ? "recording.kept" : "recording.unkept",
          entity: "call",
          entityId: seg.call.id,
          after: { segment: seg.segmentNo },
        });
      });
    },

    /** Delete early (admin, recordings.delete). The file goes from R2; the row stays as a record. */
    async remove(auth: AuthContext, segmentId: string, meta: AuditMeta) {
      if (!can(auth.permissions, "recordings.delete"))
        throw new AppError("forbidden", "Only admins can delete recordings.");
      const seg = await prisma.callRecording.findUnique({
        where: { id: segmentId },
        include: { file: true, call: { select: { id: true } } },
      });
      if (!seg || seg.status !== "stored") throw notFound("Recording");
      await deleteSegment(prisma, seg, "admin");
      await writeAudit(prisma, {
        ...meta,
        action: "recording.deleted",
        entity: "call",
        entityId: seg.call.id,
        after: { segment: seg.segmentNo },
      });
    },

    /** Marks a team call reviewed, so it leaves "Unreviewed lead calls" (§12). */
    async markReviewed(auth: AuthContext, callId: string, meta: AuditMeta) {
      if (!can(auth.permissions, "calls.read", "team"))
        throw new AppError("forbidden", "Only managers can mark calls reviewed.");
      await this.get(auth, callId);
      await prisma.call.update({
        where: { id: callId },
        data: { reviewedAt: new Date(), reviewedById: auth.user.id },
      });
      await writeAudit(prisma, {
        ...meta,
        action: "call.reviewed",
        entity: "call",
        entityId: callId,
      });
    },

    /**
     * Retention (§3.4): deletes AI and team call recordings past deleteAfter unless marked Keep.
     * Runs nightly in the worker on a pg-boss schedule. One audit row per run.
     */
    async applyRetention(now = new Date()) {
      let deleted = 0;
      for (;;) {
        const due = await prisma.callRecording.findMany({
          where: { status: "stored", keep: false, deleteAfter: { lte: now } },
          include: { file: true },
          take: 100,
        });
        if (!due.length) break;
        for (const seg of due) {
          try {
            await deleteSegment(prisma, seg, "retention");
            deleted += 1;
          } catch (err) {
            logger.error({ err, segmentId: seg.id }, "recording not deleted by retention");
            await prisma.callRecording.update({
              where: { id: seg.id },
              data: { deleteAfter: new Date(now.getTime() + DAY_MS) },
            });
          }
        }
      }
      if (deleted)
        await writeAudit(prisma, {
          actorId: null,
          action: "recording.retention",
          entity: "call_recording",
          after: { deleted },
        });
      return { deleted };
    },
  };
}

export type RecordingService = ReturnType<typeof createRecordingService>;
