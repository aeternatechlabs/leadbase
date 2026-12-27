import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@leadbase/db";
import { SarvamApiError, type SarvamDndClient } from "../../integrations/sarvam.js";
import type { Logger } from "../../lib/logger.js";

const OWN_REASON = "Leadbase CRM opt-out";
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

export async function syncSarvamDnd(
  prisma: PrismaClient,
  client: SarvamDndClient,
  logger: Logger,
  now: Date,
) {
  const { scope } = client;
  try {
    await prisma.$transaction(
      async (tx) => {
        const deadline = Date.now() + 18_000;
        const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_xact_lock(hashtext('sarvam.dnd')) AS locked`;
        if (!lock?.locked) return;

        const candidates = await tx.$queryRaw<
          { e164: string; blocked: boolean; releaseRequestedAt: Date | null }[]
        >`
        WITH blocked AS (
          SELECT DISTINCT e164
          FROM suppressions
          WHERE 'ai_call' = ANY(channels) AND e164 ~ '^[+][1-9][0-9]{7,14}$'
        )
        SELECT b.e164, true AS blocked, NULL::timestamp AS "releaseRequestedAt"
        FROM blocked b
        LEFT JOIN sarvam_dnd_sync d ON d.scope = ${scope} AND d.e164 = b.e164
        WHERE d.e164 IS NULL OR d."checkAfter" <= ${now} OR d."releaseRequestedAt" IS NOT NULL
        UNION ALL
        SELECT d.e164, false AS blocked, d."releaseRequestedAt"
        FROM sarvam_dnd_sync d
        WHERE d.scope = ${scope} AND d."checkAfter" <= ${now}
          AND d."releaseRequestedAt" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM blocked b WHERE b.e164 = d.e164)
          AND EXISTS (
            SELECT 1 FROM contact_phones p
            JOIN consents c ON c."contactId" = p."contactId"
            JOIN contacts u ON u.id = p."contactId"
            WHERE p.e164 = d.e164 AND u."mergedIntoId" IS NULL
              AND c.channel = 'ai_call' AND c."withdrawnAt" IS NULL
              AND (c."expiresAt" IS NULL OR c."expiresAt" > ${now})
              AND c."grantedAt" > d."releaseRequestedAt"
              AND c."grantedAt" <= ${now}
          )
        ORDER BY blocked DESC, e164
        LIMIT 20`;
        if (!candidates.length) return;

        let remote: Map<string, string>;
        try {
          remote = await client.list();
        } catch (error) {
          logger.warn(
            { status: error instanceof SarvamApiError ? error.status : undefined },
            "Sarvam DND export failed; sync will retry",
          );
          return;
        }

        const nextCheck = new Date(now.getTime() + DAY_MS);
        for (const item of candidates) {
          if (Date.now() > deadline) break;
          const { e164 } = item;
          const where = { scope_e164: { scope, e164 } };

          try {
            if (item.blocked) {
              let managedReason: string | null | undefined;
              if (!remote.has(e164)) {
                managedReason = OWN_REASON + " " + randomUUID();
                await client.add(e164, managedReason);
              }
              await tx.sarvamDndSync.upsert({
                where,
                create: { scope, e164, checkAfter: nextCheck, managedReason },
                update: { checkAfter: nextCheck, releaseRequestedAt: null, managedReason },
              });
              continue;
            }

            // Keep separate opt-outs recorded directly in Sarvam.
            const state = await tx.sarvamDndSync.findUniqueOrThrow({ where });
            if (state.managedReason && remote.get(e164) === state.managedReason) {
              const localStop = () =>
                tx.suppression.count({ where: { e164, channels: { has: "ai_call" } } });
              if (await localStop()) continue;
              // Revalidate after the export, in case consent was withdrawn during it.
              const active = await tx.consent.findFirst({
                where: {
                  contact: { phones: { some: { e164 } }, mergedIntoId: null },
                  channel: "ai_call",
                  grantedAt: { gt: item.releaseRequestedAt ?? now, lte: now },
                  withdrawnAt: null,
                  OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
                },
                select: { id: true },
              });
              if (!active) continue;
              await client.remove(e164);
              // A stop can arrive while the provider is processing the removal.
              if (await localStop()) {
                await client.add(e164, state.managedReason);
                await tx.sarvamDndSync.update({
                  where,
                  data: { checkAfter: nextCheck, releaseRequestedAt: null },
                });
                continue;
              }
            }
            await tx.sarvamDndSync.delete({ where });
          } catch (error) {
            const status = error instanceof SarvamApiError ? error.status : undefined;
            const checkAfter = new Date(now.getTime() + (status === 429 ? 30 : 5) * MINUTE_MS);
            await tx.sarvamDndSync.upsert({
              where,
              create: { scope, e164, checkAfter, releaseRequestedAt: item.releaseRequestedAt },
              update: {
                checkAfter,
                releaseRequestedAt: item.blocked ? null : item.releaseRequestedAt,
              },
            });
            logger.warn({ status }, "Sarvam DND update failed; sync will retry");
            if (status === 429 || status === 401 || status === 403) break;
          }
        }
      },
      { timeout: 60_000 },
    );
  } catch {
    logger.warn("Sarvam DND reconciliation did not complete; sync will retry");
  }
}
