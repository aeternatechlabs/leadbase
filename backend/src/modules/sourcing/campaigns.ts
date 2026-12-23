import { cleanupResearch, rights } from "./research.js";
import { createHash } from "node:crypto";
import type { PrismaClient, Prisma, SourcingRun, SavedSearch } from "@leadbase/db";
import {
  bandLabel,
  parseBand,
  providers,
  GOOGLE_MAPS_ACTOR,
  policySchema,
  APIFY_START_FEE_MICRO,
  strictSchema,
  searchWebsiteForRule,
  websiteRuleSchema,
  type B2BPolicy,
  type StrictSearch,
} from "@leadbase/shared";
import type { SettingsService } from "../settings/service.js";
import { istDay } from "../whatsapp/rules.js";
import { istTime, isWorkingDay, websiteDomain } from "./rules.js";
import { block, key, policy, roster, type Tx } from "./coverage.js";
import {
  buildInput,
  cost,
  decodeRow,
  estimate,
  evaluate,
  norm,
  type Snapshot,
  type Facts,
  type Proof,
} from "./strict.js";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import type { ApifyClient, ApifyLimits } from "../../integrations/apify.js";
import { ApifyError, ApifyOutputError, apifyErrorMessage } from "../../integrations/apify.js";
import { AppError } from "../../lib/errors.js";
const day = 86400000;
const micro = 1000000;
const json = (x: unknown) => x as Prisma.InputJsonValue;
import { isDeepStrictEqual as same } from "node:util";
const hash = (x: unknown) => createHash("sha256").update(JSON.stringify(x)).digest("hex");
const total = (runs: SourcingRun[]) => runs.reduce((a, r) => a + r.requested, 0);
const paid = (runs: SourcingRun[]) => runs.reduce((a, r) => a + r.ledgerMicroUsd, 0) / micro;
const lock = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.budget'))`;
export async function budget(
  tx: Tx,
  real: ApifyLimits | null,
  spent: number,
  reserve: number,
  now: Date,
  providerHeld = 0,
) {
  const p = await policy(tx);
  if (!p.enabled) return;
  if (
    !real ||
    !real.maxUsd ||
    !(Date.parse(real.cycleStart) <= +now && Date.parse(real.cycleEnd) > +now) ||
    !Number.isFinite(real.usedUsd)
  )
    block("Refresh Apify account usage and limits.");
  const a = await rights(tx);
  const other = Number(
    (
      await tx.budgetLedger.aggregate({
        where: { provider: "sourcing_network", day: { startsWith: istDay(now).slice(0, 7) } },
        _sum: { amount: true },
      })
    )._sum.amount ?? 0,
  );
  if (
    real.usedUsd + providerHeld + reserve > real.maxUsd ||
    cost(p, spent + reserve) +
      (a?.directoryMonthlyInr ?? 0) +
      (other / 1e6) * p.fx * (1 + p.tax / 100) * (1 + p.buffer / 100) >
      p.inr
  )
    block("Insufficient monthly sourcing budget including reservations.");
}
export function campaigns(
  db: PrismaClient,
  settings: SettingsService,
  api: ApifyClient | null,
  webhook: string | null,
  ledger: (tx: Tx, n: number, now: Date) => Promise<void>,
  spend: (tx: Tx, now: Date, real: ApifyLimits | null) => Promise<{ spentMicro: number }>,
  usage: () => Promise<ApifyLimits | null>,
) {
  async function configure(p: B2BPolicy, meta: AuditMeta) {
    policySchema.parse(p);
    if (new Set(p.territories.map((t) => t.id)).size !== p.territories.length)
      block("Duplicate territory ID.");
    await db.$transaction(
      async (tx) => {
        await lock(tx);
        await tx.setting.upsert({
          where: { key },
          create: { key, value: p },
          update: { value: p },
        });
        await tx.territory.updateMany({ data: { active: false } });
        await tx.agentCoverage.deleteMany({});
        for (const t of p.territories) {
          let nodeId: string | null = null;
          for (const level of ["country", "state", "city", "locality"] as const) {
            const name = t[level];
            if (!name) continue;
            const id: string = hash([nodeId, level, norm(name)]);
            await tx.territoryNode.upsert({
              where: { id },
              create: { id, parentId: nodeId, level, name },
              update: { name },
            });
            nodeId = id;
          }
          await tx.territory.upsert({
            where: { id: t.id },
            create: { nodeId, id: t.id, active: t.active, policy: t },
            update: { nodeId, active: t.active, policy: t },
          });
          if (t.agentIds) {
            if (
              (await tx.user.count({
                where: { id: { in: t.agentIds }, teamId: { in: t.teams } },
              })) !== t.agentIds.length
            )
              block("Choose distinct agents from the allowed teams.");
            await tx.agentCoverage.createMany({
              data: t.agentIds.map((agentId) => ({ agentId, territoryId: t.id })),
            });
          }
        }
        await writeAudit(tx, {
          ...meta,
          action: "sourcing.policy",
          entity: "setting",
          entityId: key,
          after: p,
        });
      },
      { timeout: 30000 },
    );
  }
  async function save(
    id: string | null,
    c: StrictSearch,
    name: string,
    line: string,
    website: string,
    author: string,
    meta: AuditMeta,
  ) {
    return db.$transaction(async (tx) => {
      await lock(tx);
      const p = await policy(tx);
      if (!(await tx.team.findUnique({ where: { id: c.team } }))) block("Select an existing team.");
      const areas = c.territories.map(
        (id) =>
          p.territories.find(
            (t) => t.id === id && t.active && t.teams.includes(c.team) && t.lines.includes(line),
          ) ?? block("Territory outside approved team or line."),
      );
      for (const [i, t] of areas.entries()) {
        if (!t.languages.some((l) => c.languages.includes(l)))
          block("No approved language in " + t.city);
        if (
          areas
            .slice(0, i)
            .some(
              (a) =>
                norm(a.country + a.state) === norm(t.country + t.state) &&
                [a.city, ...a.aliases]
                  .map(norm)
                  .some((x) => [t.city, ...t.aliases].map(norm).includes(x)) &&
                (!a.locality || !t.locality || norm(a.locality) === norm(t.locality)),
            )
        )
          block("Overlapping territories.");
      }
      if (c.roles.some((r) => !Object.hasOwn(p.aliases, r))) block("Choose an approved role.");
      if (c.industries.length * areas.length * c.ranges.length > 1000)
        block("Split this campaign into smaller searches.");
      const data = {
        kind: "strict_v1",
        name,
        businessLineId: line,
        strictTeamId: c.team,
        strict: c,
        website,
        actor: providers[c.provider],
        areas: areas.map((t) => t.city),
        categories: [],
        searchTerms: [],
        autoRefill: false,
        maxPlaces: c.limit,
        totalPlaces: c.limit,
      };
      const search = id
        ? await tx.savedSearch.update({
            where: { id, strictTeamId: c.team, businessLineId: line },
            data,
          })
        : await tx.savedSearch.create({ data: { ...data, createdById: author } });
      const snapshot: Snapshot = {
        config: c,
        line,
        areas,
        aliases: p.aliases,
        website,
        mapping: 1,
      };
      const version = await tx.searchVersion.create({
        data: { searchId: search.id, snapshot: json(snapshot), author },
      });
      await tx.searchSegment.createMany({
        data: areas.flatMap((t) =>
          c.ranges.flatMap((b) =>
            c.industries.map((industry) => ({
              versionId: version.id,
              territoryId: t.id,
              band: bandLabel(b),
              industry,
            })),
          ),
        ),
      });
      await writeAudit(tx, {
        ...meta,
        action: "sourcing.version",
        entity: "saved_search",
        entityId: search.id,
        after: { versionId: version.id },
      });
      return tx.savedSearch.update({ where: { id: search.id }, data: { versionId: version.id } });
    });
  }
  async function snapshot(tx: Tx, id: string) {
    return (await tx.searchVersion.findUniqueOrThrow({ where: { id } }))
      .snapshot as unknown as Snapshot;
  }
  // Lead Finder (Code Crafter) needs paid API access. The account plan is checked server-side
  // with a short cache, so preview, start, rerun, background jobs and child dispatch all block
  // before any paid call (blueprint §4, 17 Dec 2026).
  let planCache: { at: number; allowed: boolean } | null = null;
  async function providerAllowed(provider: string) {
    if (provider !== "crafter") return true;
    if (!api?.me) return false;
    if (!planCache || Date.now() - planCache.at > 600000) {
      try {
        const me = await api.me();
        planCache = {
          at: Date.now(),
          allowed: !!me.plan && me.plan.trim().toUpperCase() !== "FREE",
        };
      } catch {
        return false;
      }
    }
    return planCache.allowed;
  }
  async function plan(
    tx: Tx,
    search: SavedSearch,
    now: Date,
    real: ApifyLimits | null,
    scheduled: boolean,
    parent?: SourcingRun,
  ) {
    const p = await policy(tx),
      s = await settings.sourcing(),
      versionId = search.versionId ?? block("Missing version.");
    const v = await snapshot(tx, versionId),
      c = v.config;
    if (search.paused || !p.enabled || !p[c.provider].approved)
      block("Paused or missing legal and provider approval.");
    if (!(await providerAllowed(c.provider)))
      block("Lead Finder API access is unavailable on this plan.");
    if (!api || !webhook) block("Configure Apify and webhook.");
    if (!p.pilot && !p.release && scheduled) block("Release disabled.");
    if (!(Date.parse(p.rateDate) <= +now && +now - Date.parse(p.rateDate) < 31 * day))
      block("Confirm current rates and FX.");
    const line = await tx.businessLine.findUniqueOrThrow({ where: { id: v.line } });
    const rule = websiteRuleSchema.parse(line.websiteRule);
    if (
      !line.active ||
      (rule !== "any" && searchWebsiteForRule[rule] !== v.website) ||
      !same(p.aliases, v.aliases)
    )
      block("Line or role policy changed. Save a new version.");
    const date = istDay(now);
    if (
      scheduled &&
      (!p.automation ||
        p.pilot ||
        c.mode === "manual" ||
        istTime(now) < c.time ||
        !isWorkingDay(await settings.hours(), now) ||
        (c.mode === "weekly" && new Date(date).getUTCDay() !== c.weekday))
    )
      block("Outside approved schedule.");
    if (
      await tx.sourcingRun.count({
        where: {
          status: { in: ["starting", "running", "importing", "uncertain"] },
          search: { OR: [{ businessLineId: v.line }, { strictTeamId: c.team }] },
        },
      })
    )
      block("A line or team run is still in progress.");
    const history = await tx.sourcingRun.findMany({
      where: {
        kind: "strict_v1",
        versionId: { not: null },
        status: { not: "refused" },
        NOT: {
          status: "failed",
          providerRunId: null,
          chargeCheckedAt: { not: null },
          chargedMicroUsd: 0,
        },
      },
    });
    if (
      history.some(
        (r) =>
          r.provider === c.provider &&
          r.searchId === search.id &&
          r.error?.startsWith("Dataset incomplete") &&
          r.versionId === versionId,
      )
    )
      block("Provider format changed. Review and save a new version.");
    const month = history.filter((r) => istDay(r.createdAt).slice(0, 7) === date.slice(0, 7));
    const mine = month.filter((r) => r.searchId === search.id);
    const today = mine.filter((r) => istDay(r.createdAt) === date);
    if (scheduled && !parent && today.length) {
      if (
        c.mode !== "refill" ||
        today.filter((r) => r.provider !== "maps").length >= 3 ||
        today.some(
          (r) =>
            r.status !== "succeeded" ||
            +now - +r.createdAt < 3600000 ||
            (r.provider !== "maps" && !r.created),
        )
      )
        block("Daily limit, cooldown or zero yield.");
    }
    const segments = await tx.searchSegment.findMany({
      where: {
        versionId,
        paused: false,
        leaseRunId: parent?.id ?? null,
        ...(parent
          ? { id: parent.segmentId ?? "" }
          : { OR: [{ due: null }, { due: { lte: now } }] }),
      },
      orderBy: [{ lastSuccess: { sort: "asc", nulls: "first" } }, { id: "asc" }],
    });
    const allSegments = await tx.searchSegment.findMany();
    const byId = new Map(allSegments.map((x) => [x.id, x]));
    const meter = (await spend(tx, now, real)).spentMicro / micro;
    const pilot = history.filter((r) => r.provider === c.provider);
    if (
      p.pilot &&
      pilot.length &&
      (!pilot.some((r) => r.status === "succeeded" && r.placesFound > 0 && r.chargeCheckedAt) ||
        pilot.some((r) => !r.chargeCheckedAt))
    )
      block("Wait for the sample to settle and confirm the provider contract.");
    const maps = c.combined && !parent;
    const rate = p[c.provider];
    const remaining = Math.min(s.monthlyBudgetUsd - meter, real ? real.maxUsd - meter : 0);
    const inventory = await tx.prospect.findMany({
      where: {
        strictTeamId: c.team,
        status: "pool",
        expiresAt: { gt: now },
        search: { paused: false },
      },
      include: { search: { select: { versionId: true } }, run: { select: { versionId: true } } },
    });
    const valid = await tx.sourcingCandidate.findMany({
      where: {
        id: { in: inventory.map((x) => x.candidateId ?? "") },
        decision: "PASS",
        state: "released",
      },
      select: { id: true },
    });
    const suppressed = await tx.suppression.findMany({
      where: { e164: { in: inventory.map((x) => x.e164 ?? "") } },
      select: { e164: true },
    });
    const pool = inventory.filter(
      (x) =>
        x.search?.versionId === x.run?.versionId &&
        valid.some((y) => y.id === x.candidateId) &&
        !suppressed.some((y) => y.e164 === x.e164),
    );
    let priorPassed = true;
    let reason = "No due segments. Check cooldown, wave and quota.";
    for (const t of c.expansion === "automatic"
      ? v.areas
      : [...v.areas].sort((a, b) => a.priority - b.priority)) {
      if (
        !same(
          t,
          p.territories.find((x) => x.id === t.id && x.active),
        )
      )
        block("Territory changed. Save a new version.");
      const wave = v.areas.indexOf(t);
      if (wave > 0 && c.expansion === "automatic" && !priorPassed)
        block("Confirm previous wave quality before expansion.");
      if ((c.expansion === "approved" && wave >= c.wave) || (c.expansion === "fixed" && wave > 0))
        continue;
      const cityRuns = month.filter((r) => byId.get(r.segmentId ?? "")?.territoryId === t.id);
      const samples = history.filter(
        (r) => r.provider === c.provider && byId.get(r.segmentId ?? "")?.territoryId === t.id,
      );
      const checked = await tx.sourcingCandidate.findMany({
        where: {
          runId: { in: samples.filter((x) => x.status === "succeeded").map((x) => x.id) },
          OR: [
            { decision: { in: ["PASS", "REVIEW"] } },
            { reasons: { hasSome: ["REVIEW_REJECTED", "SHARED_PHONE", "wrong_number"] } },
          ],
        },
      });
      const confirmed = checked.filter(
        (x) =>
          ["verified", "released", "alternative"].includes(x.state) &&
          x.decision === "PASS" &&
          x.expiresAt > now &&
          x.reasons.includes("CONFIRMED"),
      ).length;
      priorPassed =
        checked.length >= 30 &&
        confirmed / checked.length >= 0.9 &&
        !samples.some(
          (r) =>
            r.chargedMicroUsd === null || r.chargedMicroUsd > r.capMicroUsd || !r.chargeCheckedAt,
        );
      if ((scheduled || (!p.pilot && c.automaticRelease)) && !priorPassed) {
        reason = "Needs 30 checks with 90% confirmation and no overruns.";
        continue;
      }
      const agents = await roster(tx, c, t, v.line, s, now);
      const unresolved = await tx.sourcingCandidate.count({
        where: {
          runId: {
            in: samples
              .filter((r) => r.searchId === search.id && r.versionId === versionId)
              .map((r) => r.id),
          },
          state: { in: ["pending", "verified", "reported"] },
          expiresAt: { gt: now },
        },
      });
      if (scheduled && unresolved) {
        reason = "Review outstanding candidates first.";
        continue;
      }
      const capacity = agents.reduce((a, r) => a + r.room, 0);
      // Allocate each agent's remaining slots across the team's released inventory once.
      const room = new Map(agents.map((a) => [a.id, a.room * s.refillDays]));
      const pending = new Map<string, Awaited<ReturnType<typeof roster>>>();
      for (const x of pool) {
        const area = p.territories.find((a) => a.active && a.id === x.territoryId);
        if (!area || !x.searchId) continue;
        const other = await tx.savedSearch.findUniqueOrThrow({ where: { id: x.searchId } });
        if (other.kind !== "strict_v1") continue;
        const options = await roster(
          tx,
          strictSchema.parse(other.strict),
          area,
          x.businessLineId,
          s,
          now,
          x.preferredLanguage,
        );
        if (
          !options.some((a) => a.room && !x.previousOwnerIds.includes(a.id)) &&
          area.id === t.id &&
          x.businessLineId === v.line
        )
          block("Inventory is waiting for a language-matched agent.");
        pending.set(
          x.id,
          options.filter((a) => a.room && !x.previousOwnerIds.includes(a.id)),
        );
      }
      for (const choices of [...pending.values()].sort((a, b) => a.length - b.length)) {
        const target = choices.find((a) => (room.get(a.id) ?? 0) > 0);
        if (target) room.set(target.id, (room.get(target.id) ?? 0) - 1);
      }
      const shortage = [...room.values()].reduce((a, n) => a + n, 0);
      if (!capacity || shortage <= 0) {
        reason = "No matching agent capacity or shortage.";
        continue;
      }
      for (const seg of segments
        .filter((x) => x.territoryId === t.id)
        .sort(
          (a, b) =>
            (a.lastSuccess?.getTime() ?? 0) - (b.lastSuccess?.getTime() ?? 0) ||
            c.ranges.map(bandLabel).indexOf(a.band) - c.ranges.map(bandLabel).indexOf(b.band),
        )) {
        if (
          !parent &&
          history.some(
            (r) =>
              r.searchId === search.id &&
              r.versionId !== versionId &&
              r.status === "succeeded" &&
              r.provider === c.provider &&
              byId.get(r.segmentId ?? "")?.territoryId === t.id &&
              byId.get(r.segmentId ?? "")?.band === seg.band &&
              byId.get(r.segmentId ?? "")?.industry === seg.industry &&
              +now - +(r.finishedAt ?? r.createdAt) < s.areaCooldownDays * day,
          ) &&
          !seg.lastAttempt
        ) {
          reason = "Prior search version is cooling down.";
          continue;
        }
        const band = parseBand(seg.band) ?? block("Invalid band.");
        const quota = mine.filter(
          (r) => r.provider !== "maps" && byId.get(r.segmentId ?? "")?.band === seg.band,
        );
        const prev = history.filter((r) => r.segmentId === seg.id && r.provider !== "maps");
        const used = total(prev);
        const yieldRate = used ? prev.reduce((a, r) => a + r.created, 0) / used : 0;
        if (scheduled && used && !yieldRate) {
          reason = "Zero yield. Review segment.";
          continue;
        }
        const counted = mine.filter((r) => r.provider !== "maps");
        const n = Math.min(
          c.limit,
          scheduled && !yieldRate ? shortage : Infinity,
          c.daily - total(today.filter((r) => r.provider !== "maps")),
          c.monthly - total(counted),
          (c.bandQuotas?.[seg.band] ?? c.bandQuota) - total(quota),
          t.daily -
            total(cityRuns.filter((r) => r.provider !== "maps" && istDay(r.createdAt) === date)),
          p.pilot
            ? Math.min(
                total(pilot) ? 100 - total(pilot) : 10,
                seg.band === "11-50"
                  ? 34 - total(pilot.filter((r) => byId.get(r.segmentId ?? "")?.band === seg.band))
                  : 33 - total(pilot.filter((r) => byId.get(r.segmentId ?? "")?.band === seg.band)),
              )
            : Infinity,
          scheduled ? (yieldRate ? Math.ceil(shortage / yieldRate) : 10) : Infinity,
          parent?.requested ?? Infinity,
        );
        if (n <= 0) continue;
        const estimated = estimate(p, c, n);
        const cap = Math.ceil(Math.max(rate.minimum, estimated) * 100) / 100;
        const mapEstimate = APIFY_START_FEE_MICRO / micro + (n * s.pricePer1000Usd) / 1000;
        const mapCap = Math.ceil(Math.max(0.5, mapEstimate) * 100) / 100;
        const reserve = cap + (maps ? mapCap : 0);
        if (
          cap > s.runCapUsd ||
          (maps && mapCap > s.runCapUsd) ||
          reserve > remaining ||
          paid(mine) + reserve > c.monthlyUsd ||
          paid(cityRuns) + reserve > t.monthlyUsd
        )
          block("Run, territory, campaign or account cap exceeded.");
        await budget(tx, real, meter, reserve, now);
        const area = [t.locality, t.city, t.state, t.country].filter(Boolean).join(", ");
        let domains: string[] | undefined;
        if (parent) {
          const rows = await tx.sourcingCandidate.findMany({
            where: { runId: parent.id, decision: "MATCH" },
          });
          const hosts = rows.map((x) => x.employer ?? "").filter(Boolean);
          domains = hosts.filter((x) => hosts.filter((y) => x === y).length === 1);
          if (!domains.length) block("No unambiguous domains for enrichment.");
        }
        const input = maps
          ? {
              searchStringsArray: [seg.industry],
              locationQuery: area,
              maxCrawledPlacesPerSearch: n,
            }
          : buildInput(v, t, band, seg.industry, n, domains);
        return {
          input,
          provider: maps ? "maps" : c.provider,
          actor: maps ? GOOGLE_MAPS_ACTOR : providers[c.provider],
          area,
          seg,
          n,
          capacity,
          agents: agents.filter((x) => x.room).length,
          shortage,
          estimated: maps ? mapEstimate : estimated,
          cap: maps ? mapCap : cap,
          reserve,
          remainingInr: p.inr - cost(p, meter),
          versionId,
        };
      }
    }
    block(reason);
  }
  async function preview(search: SavedSearch, now: Date) {
    try {
      const {
        area,
        seg,
        n,
        capacity,
        agents,
        shortage,
        estimated,
        reserve,
        remainingInr,
        actor,
        input,
      } = await plan(db, search, now, await usage(), false);
      if (api?.validateInput) {
        try {
          await api.validateInput(actor, input);
        } catch (error) {
          return { reason: `Provider input check failed. ${apifyErrorMessage(error)}` };
        }
      }
      return {
        area,
        segment: seg.band + " · " + seg.industry,
        n,
        capacity,
        agents,
        shortage,
        estimated,
        reserve,
        remainingInr,
        reason: null,
      };
    } catch (e) {
      if (e instanceof AppError) return { reason: e.message };
      throw e;
    }
  }
  async function start(
    searchId: string,
    trigger: string,
    actorId: string | null,
    now: Date,
    parent?: SourcingRun,
  ) {
    const real = await usage();
    if (!api || !webhook) block("Configure Apify.");
    const { run, planInfo } = await db.$transaction(
      async (tx) => {
        await lock(tx);
        const search = await tx.savedSearch.findUniqueOrThrow({ where: { id: searchId } });
        if (parent && parent.versionId !== search.versionId) block("Stale batch.");
        const a = await plan(tx, search, now, real, trigger === "schedule", parent);
        const { versionId, seg, provider } = a;
        const batchId =
          parent?.batchId ??
          (await tx.sourcingBatch.create({ data: { versionId, segmentId: seg.id } })).id;
        const cap = Math.round(a.cap * micro);
        const attemptKey = parent
          ? batchId + ":enrich"
          : [seg.id, istDay(now), trigger === "manual" ? Math.floor(+now / 60000) : 0].join(":");
        await ledger(tx, cap, now);
        const run = await tx.sourcingRun.create({
          data: {
            kind: "strict_v1",
            versionId,
            batchId,
            segmentId: seg.id,
            requested: a.n,
            provider,
            attemptKey,
            searchId,
            trigger,
            area: a.area,
            startedById: actorId,
            fingerprint: hash(a.input),
            estimateMicroUsd: Math.ceil(a.estimated * micro),
            capMicroUsd: cap,
            ledgerMicroUsd: cap,
            createdAt: now,
          },
        });
        await tx.searchSegment.update({
          where: { id: seg.id, paused: false, AND: { leaseRunId: parent?.id ?? null } },
          data: {
            leaseRunId: run.id,
            leaseUntil: new Date(+now + 3600000),
            lastAttempt: now,
            due: new Date(+now + day),
          },
        });
        await writeAudit(tx, {
          actorId,
          action: "sourcing.strict_start",
          entity: "sourcing_run",
          entityId: run.id,
          after: { cap, provider },
        });
        return { run, planInfo: a };
      },
      { timeout: 20000 },
    );
    let submitted = false;
    let accepted: Awaited<ReturnType<ApifyClient["startRun"]>> | null = null;
    try {
      await api.validateInput?.(planInfo.actor, planInfo.input);
      submitted = true;
      const remote = await api.startRun({
        actor: planInfo.actor,
        input: planInfo.input,
        maxTotalChargeUsd: planInfo.cap,
        webhookUrl: webhook,
      });
      if (!remote.id) block("No provider ID.");
      accepted = remote;
      return await db.sourcingRun.update({
        where: { id: run.id },
        data: {
          providerRunId: remote.id,
          datasetId: remote.datasetId,
          status: "running",
          build: remote.build ?? null,
        },
      });
    } catch (error) {
      const detail = apifyErrorMessage(error);
      if (accepted) {
        try {
          return await db.sourcingRun.update({
            where: { id: run.id },
            data: {
              providerRunId: accepted.id,
              datasetId: accepted.datasetId,
              status: "running",
              build: accepted.build ?? null,
              error: null,
            },
          });
        } catch {
          throw new AppError(
            "service_unavailable",
            `Apify accepted run ${accepted.id}, but its status could not be saved. Do not resubmit. ${detail}`,
          );
        }
      }
      const refused =
        !submitted ||
        (error instanceof ApifyError &&
          error.status >= 400 &&
          error.status < 500 &&
          error.status !== 408);
      await db.$transaction(async (tx) => {
        await lock(tx);
        await tx.sourcingRun.update({
          where: { id: run.id },
          data: {
            status: refused ? "refused" : "uncertain",
            error: detail,
            ...(refused
              ? { ledgerMicroUsd: 0, chargedMicroUsd: 0, finishedAt: now, chargeCheckedAt: now }
              : {}),
          },
        });
        if (refused) {
          await ledger(tx, -run.ledgerMicroUsd, run.createdAt);
          await tx.searchSegment.updateMany({
            where: { leaseRunId: run.id },
            data: {
              leaseRunId: null,
              leaseUntil: null,
              paused: true,
              reason: "Submission refused. Correct the campaign and save a new version.",
            },
          });
        }
      });
      throw new AppError(
        "service_unavailable",
        refused
          ? `Run not started. ${detail}`
          : `Submission uncertain. Reservation retained. ${detail}`,
      );
    }
  }
  async function context(tx: Tx, r: SourcingRun) {
    const v = await snapshot(tx, r.versionId ?? "");
    const seg = await tx.searchSegment.findUniqueOrThrow({ where: { id: r.segmentId ?? "" } });
    const t = v.areas.find((a) => a.id === seg.territoryId) ?? block("Unknown territory.");
    return { v, t, seg, band: parseBand(seg.band) ?? block("Invalid band.") };
  }
  const untouched = {
    candidateId: null,
    status: "pool",
    ownerId: null,
    assignedAt: null,
    previousOwnerIds: { isEmpty: true },
    firstCallAt: null,
    lastActivityAt: null,
    lastOutcome: null,
    qualifiedAt: null,
    convertedContactId: null,
    convertedLeadId: null,
    recycled: false,
    calls: { none: {} },
    tasks: { none: {} },
  };
  async function conflict(tx: Tx, f: Facts, line: string) {
    if (f.mobile && (await tx.suppression.findFirst({ where: { e164: f.mobile } })))
      return { issue: "SUPPRESSED" };
    if (f.mobile && (await tx.contactPhone.findFirst({ where: { e164: f.mobile } })))
      return { issue: "CRM_CONTACT" };
    const matches = await tx.prospect.findMany({
      where: {
        businessLineId: line,
        OR: [
          ...(f.mobile ? [{ e164: f.mobile }] : []),
          ...(f.domain ? [{ domain: f.domain }] : []),
          { name: { equals: f.company, mode: "insensitive" } },
          ...(f.placeId ? [{ placeId: f.placeId }] : []),
        ],
      },
      take: 2,
    });
    const target = matches[0];
    if (
      target &&
      (matches.length !== 1 ||
        !target.placeId ||
        (f.placeId && f.placeId !== target.placeId) ||
        !f.domain ||
        target.domain !== f.domain ||
        norm(target.name) !== norm(f.company) ||
        (target.e164 && target.e164 !== f.mobile) ||
        (target.phoneRaw && !target.e164) ||
        !(await tx.prospect.findFirst({ where: { id: target.id, ...untouched } })))
    )
      return { issue: "DUPLICATE" };
    const companies = await tx.company.findMany({
      where: {
        OR: [
          { name: { equals: f.company, mode: "insensitive" } },
          ...(f.domain ? [{ website: { contains: f.domain, mode: "insensitive" as const } }] : []),
        ],
      },
    });
    if (
      companies.some(
        (x) => norm(x.name) === norm(f.company) || websiteDomain(x.website) === f.domain,
      )
    )
      return { issue: "CRM_COMPANY" };
    return { issue: null, target };
  }
  async function review(
    id: string,
    action: string,
    actorId: string | null,
    proof?: Proof,
    now = new Date(),
  ) {
    const s = await settings.sourcing();
    return db.$transaction(async (tx) => {
      await lock(tx);
      const row = await tx.sourcingCandidate.findUniqueOrThrow({ where: { id } });
      const r = await tx.sourcingRun.findUniqueOrThrow({
        where: { id: row.runId },
        include: { search: true },
      });
      const { v, t, seg, band } = await context(tx, r);
      const p = await policy(tx),
        c = v.config;
      if (
        !p.enabled ||
        !p[c.provider].approved ||
        r.search.paused ||
        r.search.versionId !== r.versionId ||
        r.status !== "succeeded" ||
        r.provider === "maps" ||
        !same(
          p.territories.find((x) => x.id === t.id),
          t,
        ) ||
        !same(p.aliases, v.aliases)
      )
        block("Paused, incomplete or outdated run.");
      if (
        row.expiresAt <= now ||
        ["released", "expired", "suppressed", "rejected", "alternative"].includes(row.state)
      )
        block("Record unavailable.");
      await writeAudit(tx, {
        actorId,
        action: "sourcing." + action,
        entity: "candidate",
        entityId: id,
      });
      if (action === "reject")
        return tx.sourcingCandidate.update({
          where: { id },
          data: { state: "rejected", decision: "FAIL", reasons: ["REVIEW_REJECTED"] },
        });
      if (row.decision === "FAIL") block("A failed rule cannot be overridden.");
      if (proof && actorId) {
        if (Date.parse(proof.date) > +now || Date.parse(proof.date) + day * p.expiryDays <= +now)
          block("Confirmation expired or future dated.");
        await tx.candidateVerification.create({
          data: { candidateId: id, reviewer: actorId, evidence: proof },
        });
      } else
        proof = (
          await tx.candidateVerification.findFirst({
            where: { candidateId: id },
            orderBy: { createdAt: "desc" },
          })
        )?.evidence as unknown as Proof | undefined;
      const f = row.facts as unknown as Facts;
      const e = evaluate(f, v, t, band, seg.industry, proof);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.distribute'))`;
      const { issue, target } = await conflict(tx, f, v.line);
      if (target && !row.reasons.includes("MAPS_REVIEW"))
        block("A Maps match appeared after import. Review the identity before a new import.");
      if (target?.website && (proof?.absent || v.website === "without"))
        block("The Maps website conflicts with website absence.");
      if (target && !proof && e.decision !== "FAIL") {
        e.decision = "REVIEW";
        e.reasons.unshift("MAPS_REVIEW");
      }
      if (issue)
        return tx.sourcingCandidate.update({
          where: { id },
          data: {
            decision: "FAIL",
            state: issue === "SUPPRESSED" ? "suppressed" : "rejected",
            reasons: [issue],
          },
        });
      const expiresAt = proof
        ? new Date(Math.min(+row.expiresAt, Date.parse(proof.date) + p.expiryDays * day))
        : row.expiresAt;
      if (action === "release") {
        if (
          !p.release ||
          (target && (!actorId || !proof)) ||
          e.decision !== "PASS" ||
          expiresAt <= now ||
          (!actorId &&
            (!p.autoRelease ||
              p.pilot ||
              !c.automaticRelease ||
              (r.trigger === "schedule" && (!p.automation || c.mode === "manual"))))
        )
          block("Release requires approval and all checks to pass.");
        const line = await tx.businessLine.findUniqueOrThrow({ where: { id: v.line } });
        const rule = websiteRuleSchema.parse(line.websiteRule);
        if (!line.active || (rule !== "any" && searchWebsiteForRule[rule] !== v.website))
          block("Line policy changed.");
        if (!(await roster(tx, c, t, v.line, s, now, proof?.language)).some((a) => a.room))
          block("Hold for a matching agent.");
        if (f.domain) {
          const alternatives = await tx.sourcingCandidate.findMany({
            where: {
              employer: f.domain,
              decision: "PASS",
              expiresAt: { gt: now },
              state: { in: ["reported", "pending", "verified"] },
            },
          });
          const priority = (facts: Facts) =>
            c.roles.findIndex((role) =>
              [role, ...(v.aliases[role] ?? [])].some((a) => norm(a) === norm(facts.title)),
            );
          for (const other of alternatives) {
            if (other.id === id) continue;
            const rank = priority(other.facts as unknown as Facts);
            if (rank < 0) continue;
            const preferred =
              (other.state === "verified") !== !!proof
                ? other.state === "verified"
                : rank !== priority(f)
                  ? rank < priority(f)
                  : +other.createdAt !== +row.createdAt
                    ? other.createdAt > row.createdAt
                    : other.row < row.row;
            if (!preferred) continue;
            const origin = await tx.sourcingRun.findUnique({
              where: { id: other.runId },
              include: { search: true },
            });
            if (
              origin?.status === "succeeded" &&
              origin.search.businessLineId === v.line &&
              !origin.search.paused &&
              origin.versionId === origin.search.versionId
            )
              block("Review the higher priority contact for this company first.");
          }
        }
        const data = {
          phoneRaw: null,
          candidateId: id,
          strictTeamId: c.team,
          searchId: r.searchId,
          businessLineId: v.line,
          runId: r.id,
          placeId: target?.placeId || f.placeId || null,
          name: f.company,
          category: f.industry,
          categories: [f.industry],
          contactName: f.person,
          jobTitle: f.title,
          roleKey: e.role,
          e164: f.mobile,
          phoneType: "mobile",
          area: r.area,
          website: f.website || target?.website || null,
          domain: f.domain || null,
          territoryId: t.id,
          preferredLanguage: proof?.language,
          verified: !!proof,
          expiresAt,
          recommendation: e.recommendation,
          sizeLow: e.size?.min,
          sizeHigh: e.size?.max,
        };
        const prospect = target
          ? await tx.prospect.update({
              where: { id: target.id, updatedAt: target.updatedAt, AND: untouched },
              data,
            })
          : await tx.prospect.create({ data });
        if (target)
          await writeAudit(tx, {
            actorId,
            action: "sourcing.maps_enrichment",
            entity: "prospect",
            entityId: target.id,
            after: {
              candidateId: id,
              originalRun: target.runId,
              originalSearch: target.searchId,
              placeId: target.placeId,
            },
          });
        await tx.identityClaim.createMany({
          data: [
            "phone:" + f.mobile,
            "company:" + (f.domain || norm(f.company + " " + r.area)),
            "person:" + norm(f.person + " " + f.company),
          ].map((identity) => ({ identity, lineId: v.line, prospectId: prospect.id })),
        });
        if (f.domain)
          await tx.sourcingCandidate.updateMany({
            where: {
              runId: r.id,
              employer: f.domain,
              id: { not: id },
              state: { in: ["reported", "verified", "pending"] },
            },
            data: { state: "alternative" },
          });
        await tx.sourcingRun.update({ where: { id: r.id }, data: { created: { increment: 1 } } });
      }
      return tx.sourcingCandidate.update({
        where: { id },
        data: {
          state:
            action === "release"
              ? "released"
              : e.decision === "FAIL"
                ? "rejected"
                : proof && e.decision === "PASS"
                  ? "verified"
                  : "pending",
          decision: e.decision,
          reasons: proof
            ? [...e.reasons, "CONFIRMED", ...(target ? ["MAPS_REVIEW"] : [])]
            : e.reasons,
          expiresAt,
        },
      });
    });
  }
  async function finish(
    run: SourcingRun,
    final: string,
    datasetId: string | null,
    charge: number | null,
    now: Date,
  ) {
    if (!api) return;
    const { v, t, seg, band } = await context(db, run);
    const p = await policy(db),
      s = await settings.sourcing();
    const parent =
      v.config.combined && run.provider !== "maps"
        ? await db.sourcingRun.findFirst({
            where: { batchId: run.batchId, provider: "maps", status: "succeeded" },
          })
        : null;
    const matches = parent
      ? await db.sourcingCandidate.findMany({ where: { runId: parent.id, decision: "MATCH" } })
      : [];
    let offset = run.cursor;
    const startOffset = offset;
    let error: string | null = null;
    // Typed terminal outcome (§5, 17 Dec 2026): keeps remote execution, import, delivery and
    // charge state separate instead of folding every empty result into a generic failure.
    let outcome: string | null = null;
    let outcomeNote: string | null = null;
    let diagnostics = 0;
    let delivered = 0;
    let malformed = 0;
    let unsupported = 0;
    let inputProblem: string | null = null;
    let accessDenied: string | null = null;
    let actorError: string | null = null;
    let noContactNote: { message: string; count: number | null } | null = null;
    let sawEmpty = false;
    // Physical rows and delivered records are counted separately; notes no longer trip the
    // requested + 1 guard. Bounded by a page ceiling and a physical allowance.
    const PAGE = 50;
    const MAX_PAGES = 40;
    const allowance = Math.max(run.requested * 4, run.requested + 100);
    try {
      if (!datasetId) throw Error("No dataset for this run.");
      let pages = 0;
      for (;;) {
        if (pages >= MAX_PAGES || offset - startOffset >= allowance) {
          unsupported += 1;
          break;
        }
        const items = await api.datasetItems(datasetId, PAGE, offset);
        pages += 1;
        if (!items.length) {
          if (offset === 0) sawEmpty = true;
          break;
        }
        const decoded = items.map((item) => {
          try {
            return decodeRow(item, run.provider ?? "");
          } catch (cause) {
            return {
              kind: "malformed" as const,
              message: cause instanceof Error ? cause.message : "Unreadable provider row",
            };
          }
        });
        const rows: (Facts | null)[] = [];
        for (const d of decoded) {
          if (d.kind === "data") {
            rows.push(d.facts);
            delivered += 1;
          } else if (d.kind === "diagnostic") {
            rows.push(null);
            diagnostics += 1;
            if (d.code === "skipped_no_contact")
              noContactNote = { message: d.message, count: d.reportedCount };
          } else if (d.kind === "input_problem") {
            rows.push(null);
            diagnostics += 1;
            inputProblem ??= d.message;
          } else if (d.kind === "access_denied") {
            rows.push(null);
            diagnostics += 1;
            accessDenied ??= d.message;
          } else if (d.kind === "error") {
            rows.push(null);
            diagnostics += 1;
            actorError ??= d.message;
          } else if (d.kind === "malformed") {
            rows.push(null);
            malformed += 1;
          } else {
            rows.push(null);
            unsupported += 1;
          }
        }
        await db.$transaction(
          async (tx) => {
            await lock(tx);
            for (const [i, f] of rows.entries()) {
              if (!f) continue;
              const maps = run.provider === "maps";
              const e = evaluate(f, v, t, band, seg.industry);
              if (maps) {
                e.decision =
                  f.domain && !f.closed && [t.city, ...t.aliases].map(norm).includes(norm(f.city))
                    ? "MATCH"
                    : "FAIL";
                e.reasons = e.decision === "MATCH" ? [] : ["MAPS_UNMATCHED"];
              } else {
                if (v.config.combined) {
                  const hits = matches.filter((x) => x.employer === f.domain);
                  const m = hits[0]?.facts as unknown as Facts | undefined;
                  if (hits.length !== 1 || !m || norm(m.company) !== norm(f.company)) {
                    e.decision = "FAIL";
                    e.reasons.unshift("IDENTITY_CONFLICT");
                  } else f.placeId = m.placeId;
                }
                const { issue, target } = await conflict(tx, f, v.line);
                if (target && e.decision !== "FAIL") {
                  e.decision = "REVIEW";
                  e.reasons.unshift("MAPS_REVIEW");
                }
                if (issue) {
                  e.decision = "FAIL";
                  e.reasons.unshift(issue);
                }
                if (f.mobile) {
                  const others = await tx.sourcingCandidate.findMany({
                    where: { mobile: f.mobile, state: { not: "expired" } },
                  });
                  const shared = others.filter(
                    (x) => norm((x.facts as unknown as Facts).person) !== norm(f.person),
                  );
                  if (shared.length) {
                    e.decision = "FAIL";
                    e.reasons.unshift("SHARED_PHONE");
                    await tx.sourcingCandidate.updateMany({
                      where: { id: { in: shared.map((x) => x.id) } },
                      data: { decision: "FAIL", reasons: ["SHARED_PHONE"], state: "rejected" },
                    });
                  } else if (others.some((x) => x.runId === run.id)) {
                    e.decision = "FAIL";
                    e.reasons.unshift("DUPLICATE");
                  }
                }
              }
              await tx.sourcingCandidate.create({
                data: {
                  runId: run.id,
                  row: offset + i,
                  employer: f.domain || null,
                  mobile: f.mobile || null,
                  facts: f,
                  decision: e.decision,
                  reasons: e.reasons,
                  state: e.reasons.includes("SUPPRESSED")
                    ? "suppressed"
                    : e.decision === "FAIL"
                      ? "rejected"
                      : e.decision === "REVIEW"
                        ? "pending"
                        : "reported",
                  expiresAt: new Date(+now + day * Math.min(p.retentionDays, p.expiryDays)),
                },
              });
            }
            await tx.sourcingRun.update({
              where: { id: run.id, cursor: offset, status: "importing" },
              data: {
                cursor: offset + items.length,
                diagnosticRows: { increment: diagnostics },
                deliveredRows: { increment: delivered },
              },
            });
            await tx.searchSegment.update({
              where: { id: seg.id, leaseRunId: run.id },
              data: { leaseUntil: new Date(+now + 3600000) },
            });
            diagnostics = 0;
            delivered = 0;
          },
          { timeout: 30000 },
        );
        offset += items.length;
        if (items.length < PAGE) break;
      }
    } catch (cause) {
      if (!(cause instanceof ApifyOutputError) && run.failures < 2 && datasetId) {
        await db.sourcingRun.updateMany({
          where: { id: run.id, status: "importing" },
          data: { status: "running", failures: { increment: 1 } },
        });
        return;
      }
      error =
        cause instanceof ApifyOutputError
          ? `Provider reported: ${cause.message}`
          : cause instanceof Error && cause.message === "No dataset for this run."
            ? "No dataset for this run."
            : "Dataset incomplete or contract changed. Review provider.";
      final = "failed";
      outcome = "contract_error";
    }
    const rows = await db.sourcingCandidate.findMany({ where: { runId: run.id } });
    const actual = charge === null ? run.capMicroUsd : Math.round(charge * micro);
    const maps = run.provider === "maps";
    // Decide the typed outcome from the decoded rows, not from a single generic error.
    if (!outcome) {
      if (rows.length === 0) {
        if (accessDenied) {
          final = "failed";
          outcome = "access_denied";
          error = `Provider reported: ${accessDenied}`;
          outcomeNote = "Lead Finder API access is unavailable on this plan.";
        } else if (inputProblem) {
          final = "failed";
          outcome = "input_rejected";
          error = `Provider reported: ${inputProblem}`;
          outcomeNote = /countr/i.test(inputProblem)
            ? "The source rejected the country format. Review the location."
            : "The source rejected the request input. Review the location and filters.";
        } else if (actorError) {
          final = "failed";
          outcome = "actor_error";
          error = `Provider reported: ${actorError}`;
          outcomeNote = "The source could not finish this request. No new search was started.";
        } else if (noContactNote) {
          // Successful processing with zero delivered contacts: finish and release the lease.
          final = "succeeded";
          outcome = "no_contacts";
          outcomeNote = `${noContactNote.count !== null ? `${noContactNote.count} people matched. ` : ""}None met the source’s phone and email requirements.`;
        } else if (sawEmpty) {
          final = "succeeded";
          outcome = "empty";
          outcomeNote = "The source returned no records for these filters.";
        } else if (unsupported || malformed) {
          final = "failed";
          outcome = "contract_error";
          outcomeNote = "We couldn't read the result. No new search was started.";
        } else {
          final = "succeeded";
          outcome = "empty";
          outcomeNote = "The source returned no records for these filters.";
        }
      } else if (unsupported > 0) {
        final = "failed";
        outcome = "contract_error";
        outcomeNote = "Some rows could not be read. Review this run before using it.";
      } else {
        outcome = malformed > 0 || actorError || inputProblem ? "partial" : "completed";
        if (outcome === "partial")
          outcomeNote = "Some rows could not be read. The rest was imported.";
      }
    }
    const ok = final === "succeeded" && actual <= run.capMicroUsd && outcome !== "contract_error";
    const viable = rows.some((x) => x.decision !== "FAIL");
    if (!ok && !outcome) outcome = "over_cap";
    if (ok && actual > run.capMicroUsd) outcome = "over_cap";
    const noteForRun = outcomeNote ?? (error || null);
    await db.$transaction(async (tx) => {
      await lock(tx);
      await tx.sourcingRun.update({
        where: { id: run.id, status: "importing" },
        data: {
          status: ok ? final : "failed",
          finishedAt: now,
          datasetId,
          outcome,
          outcomeNote: noteForRun,
          placesFound: rows.length,
          duplicates: rows.filter((x) => x.reasons.includes("DUPLICATE")).length,
          suppressed: rows.filter((x) => x.state === "suppressed").length,
          chargedMicroUsd: charge === null ? null : actual,
          ledgerMicroUsd: actual,
          error: error ?? (ok ? null : (noteForRun ?? "Incomplete or over cap")),
        },
      });
      await ledger(tx, actual - run.ledgerMicroUsd, run.createdAt);
      await tx.searchSegment.update({
        where: { id: seg.id, leaseRunId: run.id },
        data: {
          ...(maps && ok && viable ? {} : { leaseRunId: null, leaseUntil: null }),
          paused: !ok || (!viable && !parent),
          reason: !ok
            ? ["access_denied", "actor_error", "input_rejected"].includes(outcome)
              ? error || outcomeNote || "Incomplete"
              : outcomeNote || error || "Incomplete"
            : !viable && !parent
              ? outcome === "no_contacts"
                ? "Source returned no contacts for these filters."
                : outcome === "empty"
                  ? "Source returned no records for these filters."
                  : "Zero yield"
              : null,
          ...(ok && !maps && viable
            ? { lastSuccess: now, due: new Date(+now + s.areaCooldownDays * day) }
            : {}),
        },
      });
    });
    if (!ok || !viable) return;
    if (maps) {
      try {
        await start(run.searchId, run.trigger, run.startedById, now, run);
      } catch {
        await db.searchSegment.updateMany({
          where: { id: seg.id, leaseRunId: run.id },
          data: {
            leaseRunId: null,
            leaseUntil: null,
            paused: true,
            reason: "Enrichment held. Check approvals and spend.",
          },
        });
      }
    } else if (p.autoRelease && !p.pilot && v.config.automaticRelease) {
      for (const row of rows.filter((x) => x.decision === "PASS"))
        await review(row.id, "release", null, undefined, now).catch(() => null);
    }
  }
  async function tick(now: Date) {
    const p = await policy(db);
    // Only a settled Maps parent may lose its lease after an interrupted handoff.
    const overdue = await db.searchSegment.findMany({
      where: { leaseUntil: { lte: now }, leaseRunId: { not: null } },
    });
    for (const slot of overdue) {
      if (!slot.leaseRunId) continue;
      const parent = await db.sourcingRun.findUnique({ where: { id: slot.leaseRunId } });
      if (parent?.status === "succeeded" && parent.provider === "maps")
        await db.searchSegment.updateMany({
          where: { id: slot.id, leaseRunId: parent.id },
          data: {
            leaseRunId: null,
            leaseUntil: null,
            paused: true,
            reason: "Interrupted enrichment. Review before reset.",
          },
        });
    }
    const expired = await db.sourcingCandidate.findMany({
      where: { expiresAt: { lte: now }, state: { not: "expired" } },
      take: 200,
      select: { id: true },
    });
    if (expired.length) {
      const ids = expired.map((x) => x.id);
      await db.$transaction([
        db.candidateVerification.deleteMany({ where: { candidateId: { in: ids } } }),
        db.sourcingCandidate.updateMany({
          where: { id: { in: ids } },
          data: { facts: {}, mobile: null, employer: null, state: "expired" },
        }),
      ]);
    }
    await cleanupResearch(db, now);
    if (api?.deleteDataset) {
      const old = await db.sourcingRun.findMany({
        where: {
          versionId: { not: null },
          datasetId: { not: null },
          finishedAt: { not: null },
          OR: [
            { datasetExpiresAt: { lte: now } },
            { finishedAt: { lte: new Date(+now - day * p.retentionDays) } },
          ],
        },
        take: 5,
      });
      for (const r of old)
        if (r.datasetId)
          try {
            await api.deleteDataset(r.datasetId);
            await db.sourcingRun.update({ where: { id: r.id }, data: { datasetId: null } });
          } catch {
            continue;
          }
    }
    if (!p.enabled || !p.automation || p.pilot || !isWorkingDay(await settings.hours(), now))
      return;
    const searches = (
      await db.savedSearch.findMany({
        where: { kind: "strict_v1", versionId: { not: null }, paused: false },
      })
    )
      .map((r) => ({ r, c: strictSchema.parse(r.strict) }))
      .sort((a, b) => a.c.priority - b.c.priority);
    for (const { r, c } of searches)
      if (
        c.mode !== "manual" &&
        istTime(now) >= c.time &&
        (c.mode === "refill" || r.lastScheduledDay !== istDay(now))
      ) {
        try {
          await start(r.id, "schedule", null, now);
          await db.savedSearch.update({
            where: { id: r.id },
            data: { lastScheduledDay: istDay(now) },
          });
        } catch (e) {
          if (!(e instanceof AppError)) throw e;
        }
      }
  }
  return { configure, save, preview, start, finish, tick, review, providerAllowed };
}
