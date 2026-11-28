import {
  channelsForChoice,
  type ConsentBasis,
  type ConsentChannel,
  type LeadStage,
  type ReplyChoice,
} from "@leadbase/shared";
import type { ComplianceSettings } from "../settings/schema.js";

// Consent rules from MASTER-PLAN §3.1 and §3.5. Pure functions, so the rules are unit-tested
// without a database; the service applies their results.

const DAY_MS = 24 * 60 * 60 * 1000;

export type ConsentState = {
  id: string;
  channel: string;
  purpose: string;
  basis: string | null;
  expiresAt: Date | null;
  withdrawnAt: Date | null;
};

/** When a basis that started at `from` expires. Null means no fixed expiry (§2(bb)(i)). */
export function basisExpiry(
  basis: ConsentBasis,
  from: Date,
  settings: Pick<ComplianceSettings, "enquiryDays" | "applicationDays">,
): Date | null {
  if (basis === "relationship") return null;
  const days = basis === "enquiry" ? settings.enquiryDays : settings.applicationDays;
  return new Date(from.getTime() + days * DAY_MS);
}

/** A consent counts only while it is not withdrawn and its basis has not expired. */
export function isActive(c: Pick<ConsentState, "expiresAt" | "withdrawnAt">, now: Date): boolean {
  if (c.withdrawnAt) return false;
  return c.expiresAt === null || c.expiresAt.getTime() > now.getTime();
}

export type ChannelStatus = "active" | "expired" | "withdrawn" | "none";

/** The badge shown per channel on a contact (§10): the best state among that channel's consents. */
export function channelStatus(
  consents: ConsentState[],
  channel: ConsentChannel,
  now: Date,
): ChannelStatus {
  const own = consents.filter((c) => c.channel === channel);
  if (own.length === 0) return "none";
  if (own.some((c) => isActive(c, now))) return "active";
  if (own.some((c) => !c.withdrawnAt)) return "expired";
  return "withdrawn";
}

export type NewConsent = {
  channel: ConsentChannel;
  purpose: "enquiry" | "promotional";
  basis: ConsentBasis | null;
  basisStartedAt: Date | null;
  expiresAt: Date | null;
};

export type ConsentPlan = { create: NewConsent[]; renew: { id: string; expiresAt: Date }[] };

/**
 * A website enquiry (§3.1 Renewal, §3.5). It is a new choice: it creates enquiry consents for the
 * channels the choice grants, plus promotional email if the updates box is ticked, and renews every
 * enquiry-basis consent the contact already has. Channels the contact already holds on a longer
 * basis (application, relationship) keep that basis and are not duplicated.
 */
export function planEnquiry(
  input: { choice: ReplyChoice; updates: boolean; at: Date },
  existing: ConsentState[],
  settings: Pick<ComplianceSettings, "enquiryDays" | "applicationDays">,
): ConsentPlan {
  const expiresAt = basisExpiry("enquiry", input.at, settings);
  const renew = enquiryRenewals(existing, input.at, settings);
  const renewed = new Set(renew.map((r) => r.id));
  const live = existing.filter(
    (c) => c.purpose === "enquiry" && (isActive(c, input.at) || renewed.has(c.id)),
  );

  const create: NewConsent[] = [];
  for (const channel of channelsForChoice[input.choice]) {
    if (live.some((c) => c.channel === channel)) continue;
    create.push({
      channel,
      purpose: "enquiry",
      basis: "enquiry",
      basisStartedAt: input.at,
      expiresAt,
    });
  }
  const hasPromo = existing.some(
    (c) => c.channel === "email" && c.purpose === "promotional" && isActive(c, input.at),
  );
  if (input.updates && !hasPromo) {
    create.push({
      channel: "email",
      purpose: "promotional",
      basis: null,
      basisStartedAt: null,
      expiresAt: null,
    });
  }
  return { create, renew };
}

/**
 * An inbound WhatsApp message or an email from the customer (§3.1 Renewal). It extends only the
 * enquiry-basis consents the contact already has, including recently expired ones, and never adds
 * a channel. Withdrawn consents stay withdrawn.
 */
export function enquiryRenewals(
  existing: ConsentState[],
  at: Date,
  settings: Pick<ComplianceSettings, "enquiryDays" | "applicationDays">,
): { id: string; expiresAt: Date }[] {
  const expiresAt = basisExpiry("enquiry", at, settings);
  if (!expiresAt) return [];
  return existing
    .filter((c) => c.purpose === "enquiry" && c.basis === "enquiry" && !c.withdrawnAt)
    .filter((c) => !c.expiresAt || c.expiresAt.getTime() < expiresAt.getTime())
    .map((c) => ({ id: c.id, expiresAt }));
}

/** Which basis a lead stage starts, if any (§3.1, admin setting). Relationship wins over application. */
export function basisForStage(
  stage: LeadStage,
  settings: Pick<ComplianceSettings, "stageBasis">,
): "application" | "relationship" | null {
  if (settings.stageBasis.relationship.includes(stage)) return "relationship";
  if (settings.stageBasis.application.includes(stage)) return "application";
  return null;
}

/**
 * Moving a lead to a stage that starts a longer basis upgrades the contact's live enquiry consents
 * to that basis (§3.1). It never adds a channel, never shortens a longer basis, and never revives
 * a withdrawn consent.
 */
export function stageUpgrades(
  stage: LeadStage,
  existing: ConsentState[],
  at: Date,
  settings: Pick<ComplianceSettings, "stageBasis" | "enquiryDays" | "applicationDays">,
): { id: string; basis: ConsentBasis; expiresAt: Date | null }[] {
  const basis = basisForStage(stage, settings);
  if (!basis) return [];
  const expiresAt = basisExpiry(basis, at, settings);
  const rank: Record<ConsentBasis, number> = { enquiry: 1, application: 2, relationship: 3 };
  const rankOf = (b: string | null) => (b && b in rank ? rank[b as ConsentBasis] : 0);
  return existing
    .filter((c) => c.purpose === "enquiry" && isActive(c, at))
    .filter((c) => rankOf(c.basis) < rank[basis])
    .map((c) => ({ id: c.id, basis, expiresAt }));
}
