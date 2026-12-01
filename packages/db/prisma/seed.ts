import { defaultTags } from "@leadbase/shared";
import { createPrismaClient } from "../src/client.js";
import { seedBusinessLines, seedSystemRoles } from "../src/seed-roles.js";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");

const prisma = createPrismaClient(url);
try {
  await seedSystemRoles(prisma);
  await seedBusinessLines(prisma);
  // Idempotent: existing tags, and any an admin added, are kept.
  await prisma.tag.createMany({
    data: defaultTags.map((name) => ({ name })),
    skipDuplicates: true,
  });
  console.log("Seeded system roles and starting tags.");
} finally {
  await prisma.$disconnect();
}
