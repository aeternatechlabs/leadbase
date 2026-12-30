import type { Prisma, PrismaClient } from "@leadbase/db";
import type { z } from "zod";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { AppError } from "../../lib/errors.js";
import {
  aiCallsSchema,
  aiSchema,
  budgetsSchema,
  defaultAiCalls,
  defaultDialer,
  defaultRecording,
  dialerSchema,
  recordingSchema,
  complianceSchema,
  defaultAi,
  defaultBudgets,
  defaultCompliance,
  defaultHours,
  defaultWhatsapp,
  hoursSchema,
  settingKeys,
  whatsappSchema,
  defaultSourcing,
  sourcingSchema,
  defaultNumbers,
  numbersSchema,
  type NumbersSettings,
  type SourcingSettings,
  type AiCallSettings,
  type AiSettings,
  type BudgetSettings,
  type DialerSettings,
  type RecordingSettings,
  type ComplianceSettings,
  type HoursSettings,
  type WhatsappSettings,
} from "./schema.js";

type Db = PrismaClient | Prisma.TransactionClient;

/** Reads a setting, falling back to the default when it is missing or no longer valid. */
async function read<T>(db: Db, key: string, schema: z.ZodType<T>, fallback: T): Promise<T> {
  const row = await db.setting.findUnique({ where: { key } });
  const parsed = schema.safeParse(row?.value);
  return parsed.success ? parsed.data : fallback;
}

export function createSettingsService(prisma: PrismaClient) {
  async function writeSetting<T>(
    tx: Prisma.TransactionClient,
    key: string,
    value: T,
    meta: AuditMeta,
    before: T,
  ) {
    const json = value as Prisma.InputJsonValue;
    await tx.setting.upsert({
      where: { key },
      create: { key, value: json },
      update: { value: json },
    });
    await writeAudit(tx, {
      ...meta,
      action: "settings.updated",
      entity: "setting",
      entityId: key,
      before,
      after: value,
    });
    return value;
  }

  function write<T>(key: string, value: T, meta: AuditMeta, before: T) {
    return prisma.$transaction((tx) => writeSetting(tx, key, value, meta, before));
  }

  return {
    hours: (db: Db = prisma): Promise<HoursSettings> =>
      read(db, settingKeys.hours, hoursSchema, defaultHours),
    compliance: (db: Db = prisma): Promise<ComplianceSettings> =>
      read(db, settingKeys.compliance, complianceSchema, defaultCompliance),
    ai: (db: Db = prisma): Promise<AiSettings> => read(db, settingKeys.ai, aiSchema, defaultAi),
    whatsapp: (db: Db = prisma): Promise<WhatsappSettings> =>
      read(db, settingKeys.whatsapp, whatsappSchema, defaultWhatsapp),
    budgets: (db: Db = prisma): Promise<BudgetSettings> =>
      read(db, settingKeys.budgets, budgetsSchema, defaultBudgets),
    aiCalls: (db: Db = prisma): Promise<AiCallSettings> =>
      read(db, settingKeys.aiCalls, aiCallsSchema, defaultAiCalls),
    recording: (db: Db = prisma): Promise<RecordingSettings> =>
      read(db, settingKeys.recording, recordingSchema, defaultRecording),
    dialer: (db: Db = prisma): Promise<DialerSettings> =>
      read(db, settingKeys.dialer, dialerSchema, defaultDialer),

    async setHours(input: z.input<typeof hoursSchema>, meta: AuditMeta) {
      const before = await this.hours();
      return write(settingKeys.hours, hoursSchema.parse({ ...before, ...input }), meta, before);
    },
    async setCompliance(
      input: z.input<typeof complianceSchema>,
      meta: AuditMeta,
      canChangeSarvamFallback = false,
    ) {
      return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('settings.compliance'))`;
        const before = await this.compliance(tx);
        const next = complianceSchema.parse({
          ...input,
          sarvamOrdinaryUntil140: input.sarvamOrdinaryUntil140 ?? before.sarvamOrdinaryUntil140,
        });
        if (
          !canChangeSarvamFallback &&
          next.sarvamOrdinaryUntil140 !== before.sarvamOrdinaryUntil140
        )
          throw new AppError(
            "forbidden",
            "Only an admin can change Allow ordinary number for Sarvam cold AI calls.",
          );
        return writeSetting(tx, settingKeys.compliance, next, meta, before);
      });
    },
    async setAi(input: AiSettings, meta: AuditMeta) {
      return write(settingKeys.ai, input, meta, await this.ai());
    },
    async setWhatsapp(input: WhatsappSettings, meta: AuditMeta) {
      return write(settingKeys.whatsapp, input, meta, await this.whatsapp());
    },
    async setBudgets(input: BudgetSettings, meta: AuditMeta) {
      const before = await this.budgets();
      if (input.sarvamInrPerDay > 50_000 && input.sarvamInrPerDay !== before.sarvamInrPerDay)
        throw new AppError("validation_failed", "The daily AI budget cannot exceed ₹50,000.");
      return write(settingKeys.budgets, input, meta, before);
    },
    async setAiCalls(input: z.input<typeof aiCallsSchema>, meta: AuditMeta) {
      const before = await this.aiCalls();
      const next = aiCallsSchema.parse({ ...before, ...input });
      const outbound = (await this.hours()).outbound;
      const window = next.callingWindow;
      if (
        window &&
        (window.start < outbound.start ||
          window.end > outbound.end ||
          window.days.some((day) => !outbound.days.includes(day)))
      )
        throw new AppError("validation_failed", "AI calling hours must fit within outbound hours.");
      return write(settingKeys.aiCalls, next, meta, before);
    },
    async setRecording(input: RecordingSettings, meta: AuditMeta) {
      return write(settingKeys.recording, input, meta, await this.recording());
    },
    async setDialer(input: DialerSettings, meta: AuditMeta) {
      return write(settingKeys.dialer, input, meta, await this.dialer());
    },
    sourcing: (db: Db = prisma): Promise<SourcingSettings> =>
      read(db, settingKeys.sourcing, sourcingSchema, defaultSourcing),
    async setSourcing(input: SourcingSettings, meta: AuditMeta) {
      return write(settingKeys.sourcing, input, meta, await this.sourcing());
    },
    numbers: (db: Db = prisma): Promise<NumbersSettings> =>
      read(db, settingKeys.numbers, numbersSchema, defaultNumbers),
    async setNumbers(input: NumbersSettings, meta: AuditMeta) {
      return write(settingKeys.numbers, input, meta, await this.numbers());
    },
  };
}

export type SettingsService = ReturnType<typeof createSettingsService>;
