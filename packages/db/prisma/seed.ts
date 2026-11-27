import { createPrismaClient } from "../src/client.js";
import { seedSystemRoles } from "../src/seed-roles.js";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");

const prisma = createPrismaClient(url);
try {
  await seedSystemRoles(prisma);
  console.log("Seeded system roles.");
} finally {
  await prisma.$disconnect();
}
