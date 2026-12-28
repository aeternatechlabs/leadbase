import type { PrismaClient } from "@leadbase/db";
import { templateLanguageSchema, templatePurposeSchema } from "@leadbase/shared";
import { z } from "zod";
import type { MetaClient } from "../../integrations/meta.js";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { AppError, notFound, providerError } from "../../lib/errors.js";
import { templateProblems, templateVariables } from "../whatsapp/rules.js";

// Template management (MASTER-PLAN §3.3, §20 Phase 3): create, submit to Meta, sync status, and
// the list the inbox picks from. Meta reviews each submission; status changes also arrive by
// webhook (message_template_status_update).

const variableSchema = z.object({
  name: z.string().regex(/^[a-z_][a-z0-9_]*$/),
  example: z.string().trim().min(1).max(200),
});

export const templateInputSchema = z.object({
  name: z
    .string()
    .trim()
    .regex(/^[a-z0-9_]{1,512}$/, "Use lowercase letters, numbers and underscores."),
  language: templateLanguageSchema,
  category: z.enum(["UTILITY", "MARKETING"]),
  purpose: templatePurposeSchema,
  body: z.string().trim().min(1).max(1024),
  footer: z.string().trim().max(60).nullable().optional(),
  variables: z.array(variableSchema).max(10),
});
export type TemplateInput = z.infer<typeof templateInputSchema>;

/** Editable only before Meta has it, or after a rejection. */
const editable = new Set(["DRAFT", "REJECTED"]);

export function createTemplateService(prisma: PrismaClient, deps: { meta: MetaClient | null }) {
  function validate(input: TemplateInput) {
    const problems = templateProblems(input.body, input.variables);
    const used = templateVariables(input.body);
    const extra = input.variables.filter((v) => !used.includes(v.name));
    if (extra.length)
      problems.push(`Remove unused variables: ${extra.map((v) => v.name).join(", ")}.`);
    if (problems.length)
      throw new AppError("validation_failed", problems.join(" "), { body: problems });
    // Keep variables in the order they appear in the body.
    return used.map((n) => input.variables.find((v) => v.name === n) ?? { name: n, example: "" });
  }

  return {
    list(filter: { status?: string } = {}) {
      return prisma.template.findMany({
        where: filter.status ? { status: filter.status } : {},
        orderBy: [{ name: "asc" }, { language: "asc" }],
      });
    },

    async create(input: TemplateInput, meta: AuditMeta) {
      const variables = validate(input);
      return prisma.$transaction(async (tx) => {
        const exists = await tx.template.findUnique({
          where: { name_language: { name: input.name, language: input.language } },
        });
        if (exists)
          throw new AppError("conflict", "A template with this name and language exists.");
        const row = await tx.template.create({
          data: { ...input, footer: input.footer ?? null, variables },
        });
        await writeAudit(tx, {
          ...meta,
          action: "template.created",
          entity: "template",
          entityId: row.id,
          after: { name: row.name, language: row.language },
        });
        return row;
      });
    },

    async update(id: string, input: TemplateInput, meta: AuditMeta) {
      const variables = validate(input);
      return prisma.$transaction(async (tx) => {
        const row = await tx.template.findUnique({ where: { id } });
        if (!row) throw notFound("Template");
        if (!editable.has(row.status))
          throw new AppError("conflict", "Meta is reviewing or has approved this template.");
        const updated = await tx.template.update({
          where: { id },
          data: {
            body: input.body,
            footer: input.footer ?? null,
            category: input.category,
            purpose: input.purpose,
            variables,
            status: "DRAFT",
            rejectedReason: null,
          },
        });
        await writeAudit(tx, {
          ...meta,
          action: "template.edited",
          entity: "template",
          entityId: id,
        });
        return updated;
      });
    },

    /** Submits a draft (or rejected) template to Meta for review. */
    async submit(id: string, meta: AuditMeta) {
      if (!deps.meta)
        throw new AppError("service_unavailable", "WhatsApp is not connected on this server.");
      const row = await prisma.template.findUnique({ where: { id } });
      if (!row) throw notFound("Template");
      if (!editable.has(row.status))
        throw new AppError("conflict", "This template is already with Meta.");
      const variables = row.variables as { name: string; example: string }[];
      const res = await deps.meta
        .createTemplate({
          name: row.name,
          language: row.language,
          category: row.category,
          components: [
            {
              type: "BODY",
              text: row.body,
              ...(variables.length
                ? {
                    example: {
                      body_text_named_params: variables.map((v) => ({
                        param_name: v.name,
                        example: v.example,
                      })),
                    },
                  }
                : {}),
            },
            ...(row.footer ? [{ type: "FOOTER" as const, text: row.footer }] : []),
          ],
        })
        .catch((err: unknown) => {
          throw providerError("Meta", err);
        });
      return prisma.$transaction(async (tx) => {
        const updated = await tx.template.update({
          where: { id },
          data: {
            metaTemplateId: res.id,
            status: res.status,
            category: res.category,
            submittedAt: new Date(),
            syncedAt: new Date(),
          },
        });
        await writeAudit(tx, {
          ...meta,
          action: "template.submitted",
          entity: "template",
          entityId: id,
          after: { status: res.status, category: res.category },
        });
        return updated;
      });
    },

    /**
     * Pulls status and category from Meta for every template it knows (§14: hourly sync until
     * n8n takes it over in Phase 7). Templates that exist only in WhatsApp Manager are left out.
     */
    async sync() {
      if (!deps.meta) throw new AppError("service_unavailable", "WhatsApp is not connected.");
      const remote = await deps.meta.listTemplates().catch((err: unknown) => {
        throw providerError("Meta", err);
      });
      let updated = 0;
      for (const t of remote) {
        const where = { name_language: { name: t.name, language: t.language } };
        const local = await prisma.template.findUnique({ where });
        if (!local) continue;
        await prisma.template.update({
          where,
          data: {
            metaTemplateId: t.id,
            status: t.status,
            category: t.category,
            rejectedReason:
              t.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason : null,
            syncedAt: new Date(),
          },
        });
        updated++;
      }
      return { updated, remote: remote.length };
    },

    /**
     * Loads the approved templates from docs/whatsapp/templates.md as drafts. A draft that was
     * never sent to Meta takes the current text, so a rewording reaches it; anything Meta has
     * seen is left as is.
     */
    async seed(rows: TemplateInput[]) {
      let created = 0;
      let refreshed = 0;
      for (const r of rows) {
        const variables = validate(r);
        const data = { body: r.body, footer: r.footer ?? null, category: r.category, variables };
        const res = await prisma.template.createMany({
          data: [{ ...r, ...data }],
          skipDuplicates: true,
        });
        created += res.count;
        if (res.count) continue;
        const updated = await prisma.template.updateMany({
          where: { name: r.name, language: r.language, status: "DRAFT", metaTemplateId: null },
          data,
        });
        refreshed += updated.count;
      }
      return { created, refreshed };
    },
  };
}

export type TemplateService = ReturnType<typeof createTemplateService>;
