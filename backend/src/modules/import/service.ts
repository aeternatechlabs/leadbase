import type { PrismaClient } from "@leadbase/db";
import { can, serviceSlugs, type ServiceSlug } from "@leadbase/shared";
import { parse } from "csv-parse/sync";
import { z } from "zod";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { AppError } from "../../lib/errors.js";
import { emailKey, toE164 } from "../../lib/phone.js";
import { requireScope } from "../access/scope.js";
import { pickAssignee } from "../assignment/service.js";
import type { AuthContext } from "../auth/types.js";
import type { ConsentService } from "../consent/service.js";
import { consentSourceSchema } from "../contacts/schema.js";
import { findOrCreateContact } from "../contacts/service.js";

// CSV import with a required consent source (MASTER-PLAN §10, §20 Phase 2). The person importing
// says which channels the people in the file agreed to and how; every row gets consents with that
// evidence plus the file name and row number. Rows are validated first; a preview (dryRun) shows
// what would happen without writing anything.

export const MAX_ROWS = 2000;

export const importSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  /** The file's text. The CRM reads the file in the browser; the API body limit caps its size. */
  csv: z
    .string()
    .min(1, "The file is empty.")
    .max(900_000, "The file is too large; split it into parts of 2,000 rows."),
  consent: consentSourceSchema,
  dryRun: z.boolean().default(true),
});

const HEADERS = {
  name: ["name", "full name", "contact name"],
  email: ["email", "email address", "e-mail"],
  phone: ["phone", "mobile", "phone number", "mobile number"],
  company: ["company", "company name", "organisation", "organization"],
  services: ["services", "service", "service interest"],
} as const;

type RowResult = {
  row: number;
  status: "new" | "existing" | "rejected";
  reason?: string;
  name?: string;
};

function column(headers: string[], key: keyof typeof HEADERS): number {
  const names: readonly string[] = HEADERS[key];
  return headers.findIndex((h) => names.includes(h.trim().toLowerCase()));
}

function parseServices(cell: string | undefined): ServiceSlug[] {
  if (!cell) return [];
  const wanted = cell
    .toLowerCase()
    .split(/[;,|]/)
    .map((s) => s.trim());
  return serviceSlugs.filter(
    (slug) => wanted.includes(slug) || wanted.includes(slug.replace(/-/g, " ")),
  );
}

export function createImportService(prisma: PrismaClient, consent: ConsentService) {
  return {
    async run(auth: AuthContext, input: z.infer<typeof importSchema>, meta: AuditMeta) {
      requireScope(auth, "leads.write");
      let records: string[][];
      try {
        records = parse(input.csv, {
          skip_empty_lines: true,
          trim: true,
          bom: true,
          relax_column_count: true,
        });
      } catch {
        throw new AppError("validation_failed", "Some fields are invalid.", {
          csv: ["This isn't a readable CSV file."],
        });
      }
      const [headers, ...rows] = records;
      if (!headers)
        throw new AppError("validation_failed", "Some fields are invalid.", {
          csv: ["The file is empty."],
        });
      const col = {
        name: column(headers, "name"),
        email: column(headers, "email"),
        phone: column(headers, "phone"),
        company: column(headers, "company"),
        services: column(headers, "services"),
      };
      if (col.name < 0 || (col.email < 0 && col.phone < 0)) {
        throw new AppError("validation_failed", "Some fields are invalid.", {
          csv: ["The first row must have a Name column and a Phone or Email column."],
        });
      }
      if (rows.length > MAX_ROWS) {
        throw new AppError("validation_failed", "Some fields are invalid.", {
          csv: [`Import at most ${MAX_ROWS} rows at a time.`],
        });
      }

      const results: RowResult[] = [];
      const seen = new Set<string>();
      const valid: {
        row: number;
        name: string;
        email: string | null;
        e164: string | null;
        company: string | null;
        services: ServiceSlug[];
      }[] = [];
      rows.forEach((cells, i) => {
        const row = i + 2;
        const name = cells[col.name]?.trim() ?? "";
        const email = col.email >= 0 ? cells[col.email]?.trim() || null : null;
        const phoneRaw = col.phone >= 0 ? cells[col.phone]?.trim() || null : null;
        const e164 = phoneRaw ? toE164(phoneRaw) : null;
        const reject = (reason: string) => results.push({ row, status: "rejected", reason, name });
        if (!name) return reject("No name.");
        if (phoneRaw && !e164) return reject("The phone number isn't valid.");
        if (email && !z.email().safeParse(email).success)
          return reject("The email address isn't valid.");
        if (!e164 && !email) return reject("No phone number or email address.");
        const key = e164 ?? emailKey(email) ?? "";
        if (seen.has(key)) return reject("Repeats an earlier row in this file.");
        seen.add(key);
        valid.push({
          row,
          name,
          email,
          e164,
          company: col.company >= 0 ? cells[col.company]?.trim() || null : null,
          services: parseServices(cells[col.services]),
        });
      });

      // Mark matches with existing contacts (duplicates rule, §10). They get a new lead and consent,
      // and keep their owner.
      const phones = valid.flatMap((v) => (v.e164 ? [v.e164] : []));
      const emails = valid.flatMap((v) => (v.email ? [emailKey(v.email) ?? ""] : []));
      const existingPhones = new Set(
        (
          await prisma.contactPhone.findMany({
            where: { e164: { in: phones }, contact: { mergedIntoId: null } },
            select: { e164: true },
          })
        ).map((p) => p.e164),
      );
      const existingEmails = new Set(
        (
          await prisma.contact.findMany({
            where: { emailKey: { in: emails }, mergedIntoId: null },
            select: { emailKey: true },
          })
        ).map((c) => c.emailKey),
      );
      for (const v of valid) {
        const existing =
          (v.e164 && existingPhones.has(v.e164)) ||
          (v.email && existingEmails.has(emailKey(v.email)));
        results.push({ row: v.row, status: existing ? "existing" : "new", name: v.name });
      }
      results.sort((a, b) => a.row - b.row);
      const summary = {
        rows: rows.length,
        new: results.filter((r) => r.status === "new").length,
        existing: results.filter((r) => r.status === "existing").length,
        rejected: results.filter((r) => r.status === "rejected").length,
      };
      if (input.dryRun) return { dryRun: true, summary, results };

      const canAssign = can(auth.permissions, "leads.assign");
      const at = new Date();
      let created = 0;
      for (const v of valid) {
        await prisma.$transaction(async (tx) => {
          const ownerId = canAssign ? await pickAssignee(tx) : auth.user.id;
          const contact = await findOrCreateContact(tx, {
            name: v.name,
            email: v.email,
            e164: v.e164,
            source: "import",
            ownerId,
          });
          if (v.company) {
            const company =
              (await tx.company.findFirst({
                where: { name: { equals: v.company, mode: "insensitive" } },
              })) ?? (await tx.company.create({ data: { name: v.company } }));
            await tx.contact.update({ where: { id: contact.id }, data: { companyId: company.id } });
          }
          const lead = await tx.lead.create({
            data: {
              contactId: contact.id,
              source: "import",
              ownerId: contact.ownerId ?? ownerId,
              serviceInterest: v.services,
              stageHistory: { create: { toStage: "new", changedById: auth.user.id } },
            },
          });
          await consent.record(tx, {
            contactId: contact.id,
            leadId: lead.id,
            channels: input.consent.channels,
            at,
            evidence: {
              source: "import",
              sourceRef: `${input.fileName}#row${v.row}`,
              wordingVersion: "import-v1",
              wordingText: input.consent.evidence,
            },
          });
          created += 1;
        });
      }
      await writeAudit(prisma, {
        ...meta,
        action: "import.completed",
        entity: "lead",
        after: {
          fileName: input.fileName,
          ...summary,
          leadsCreated: created,
          consentChannels: input.consent.channels,
          consentSource: input.consent.evidence,
        },
      });
      return { dryRun: false, summary: { ...summary, leadsCreated: created }, results };
    },
  };
}

export type ImportService = ReturnType<typeof createImportService>;
