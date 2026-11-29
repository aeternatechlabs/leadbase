import type { Prisma, PrismaClient } from "@leadbase/db";
import type { z } from "zod";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import {
  aiSchema,
  budgetsSchema,
  complianceSchema,
  defaultAi,
  defaultBudgets,
  defaultCompliance,
  defaultHours,
  defaultWhatsapp,
  hoursSchema,
  settingKeys,
  whatsappSchema,
  type AiSettings,
  type BudgetSettings,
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
  async function write<T>(key: string, value: T, meta: AuditMeta, before: T) {
    await prisma.$transaction(async (tx) => {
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
    });
    return value;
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

    async setHours(input: HoursSettings, meta: AuditMeta) {
      return write(settingKeys.hours, input, meta, await this.hours());
    },
    async setCompliance(input: ComplianceSettings, meta: AuditMeta) {
      return write(settingKeys.compliance, input, meta, await this.compliance());
    },
    async setAi(input: AiSettings, meta: AuditMeta) {
      return write(settingKeys.ai, input, meta, await this.ai());
    },
    async setWhatsapp(input: WhatsappSettings, meta: AuditMeta) {
      return write(settingKeys.whatsapp, input, meta, await this.whatsapp());
    },
    async setBudgets(input: BudgetSettings, meta: AuditMeta) {
      return write(settingKeys.budgets, input, meta, await this.budgets());
    },
  };
}

export type SettingsService = ReturnType<typeof createSettingsService>;
