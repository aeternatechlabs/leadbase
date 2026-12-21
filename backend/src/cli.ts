/* eslint-disable no-console -- command-line tool output */
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline";
import { createPrismaClient } from "@leadbase/db";
import { loadEnv } from "./config/env.js";
import { createLogger } from "./lib/logger.js";
import { createMailer } from "./lib/mailer.js";
import { createAuth } from "./modules/auth/auth.js";
import { createKnowledgeService } from "./modules/knowledge/service.js";
import { knowledgeV1 } from "./modules/knowledge/seed-data.js";
import { createTemplateService } from "./modules/templates/service.js";
import { approvedTemplates } from "./modules/templates/seed-data.js";
import { createUnifiedBackfill } from "./modules/sourcing/unified/backfill.js";
import { seedAdmins, setupBreakGlass } from "./modules/users/bootstrap.js";

const usage = `Usage:
  pnpm --filter @leadbase/backend cli seed-whatsapp
  pnpm --filter @leadbase/backend cli seed-admins <email> [email...]
  pnpm --filter @leadbase/backend cli break-glass <email>
  pnpm --filter @leadbase/backend cli backfill-unified --dry-run [--limit N]
  pnpm --filter @leadbase/backend cli backfill-unified --apply [--limit N]`;

/** Reads a line without echoing it, so the password never appears on screen or in history. */
function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: stdin, output: stdout, terminal: true });
    const write = stdout.write.bind(stdout);
    stdout.write = (chunk: string | Uint8Array) =>
      typeof chunk === "string" && chunk.startsWith(question) ? write(chunk) : true;
    rl.question(question, (answer) => {
      stdout.write = write;
      write("\n");
      rl.close();
      resolve(answer);
    });
  });
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (
    !command ||
    (args.length === 0 && command !== "seed-whatsapp" && command !== "backfill-unified")
  ) {
    console.log(usage);
    process.exitCode = 1;
    return;
  }
  const env = loadEnv();
  const prisma = createPrismaClient(env.DATABASE_URL);
  try {
    if (command === "seed-whatsapp") {
      const kb = await createKnowledgeService(prisma).seedIfEmpty(knowledgeV1);
      console.log(kb ? "Knowledge v1 seeded as live." : "Knowledge already exists; left as is.");
      const t = await createTemplateService(prisma, { meta: null }).seed(approvedTemplates);
      console.log(
        `Templates: ${t.created} new drafts, ${t.refreshed} unsent drafts updated to the current text.`,
      );
      return;
    }
    if (command === "backfill-unified") {
      const dryRun = !args.includes("--apply");
      const i = args.indexOf("--limit");
      const limit = i >= 0 ? Number(args[i + 1]) : undefined;
      const backfill = createUnifiedBackfill(prisma);
      const report = dryRun
        ? await backfill.dryRun({ limit: Number.isFinite(limit) ? limit : undefined })
        : await backfill.apply({ limit: Number.isFinite(limit) ? limit : undefined });
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    if (command === "seed-admins") {
      for (const r of await seedAdmins(prisma, args, env.ALLOWED_EMAIL_DOMAIN)) {
        console.log(`${r.status}: ${r.email} (Admin)`);
      }
      return;
    }
    if (command === "break-glass") {
      if (!stdin.isTTY) throw new Error("Run this in an interactive terminal");
      const password = await askHidden("New break-glass password (16+ characters): ");
      const confirm = await askHidden("Repeat the password: ");
      if (password !== confirm) throw new Error("Passwords do not match");
      const logger = createLogger("silent");
      const auth = createAuth({ env, prisma, logger, mailer: createMailer(env) });
      const result = await setupBreakGlass(prisma, auth, { email: args[0] ?? "", password });
      console.log(
        "\nBreak-glass account ready. Shown once; store it offline, not in chat or email.",
      );
      console.log(
        "\n1. Add this to an authenticator app (paste as a setup key URI or make a QR from it):",
      );
      console.log(`   ${result.totpURI}`);
      console.log("\n2. One-time backup codes:");
      for (const code of result.backupCodes) console.log(`   ${code}`);
      return;
    }
    console.log(usage);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
