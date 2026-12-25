import type { PrismaClient } from "@leadbase/db";
import type { CallPurpose, RecordingRule } from "@leadbase/shared";

/**
 * Default call types and recording rules (MASTER-PLAN §11.4), approved by the owner on 29 Nov
 * 2026. The Phase 5 migration inserts them; this re-creates any that are missing (tests and the
 * e2e server start from an empty database). Existing rows are left as admins edited them.
 */
export const defaultCallTypes: {
  id: string;
  name: string;
  key: string | null;
  purpose: CallPurpose;
  recordingRule: RecordingRule;
  defaultOn: boolean;
  sortOrder: number;
}[] = [
  {
    id: "calltype_lead_call",
    name: "Lead call",
    key: null,
    purpose: "service",
    recordingRule: "always",
    defaultOn: true,
    sortOrder: 1,
  },
  {
    id: "calltype_follow_up",
    name: "Follow-up",
    key: null,
    purpose: "service",
    recordingRule: "agent",
    defaultOn: true,
    sortOrder: 2,
  },
  {
    id: "calltype_confirmation",
    name: "Confirmation",
    key: null,
    purpose: "service",
    recordingRule: "never",
    defaultOn: false,
    sortOrder: 3,
  },
  {
    id: "calltype_client_support",
    name: "Client support",
    key: null,
    purpose: "service",
    recordingRule: "agent",
    defaultOn: false,
    sortOrder: 4,
  },
  {
    id: "calltype_inbound",
    name: "Inbound",
    key: "inbound",
    purpose: "service",
    recordingRule: "always",
    defaultOn: true,
    sortOrder: 5,
  },
  {
    id: "calltype_sales_outreach",
    name: "Sales outreach",
    key: null,
    purpose: "promotional",
    recordingRule: "agent",
    defaultOn: true,
    sortOrder: 6,
  },
];

export async function seedCallTypes(prisma: PrismaClient): Promise<void> {
  await prisma.callType.createMany({ data: defaultCallTypes, skipDuplicates: true });
}
