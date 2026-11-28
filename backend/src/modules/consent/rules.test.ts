import { describe, expect, it } from "vitest";
import { defaultCompliance } from "../settings/schema.js";
import {
  basisExpiry,
  channelStatus,
  enquiryRenewals,
  planEnquiry,
  stageUpgrades,
  type ConsentState,
} from "./rules.js";

const settings = defaultCompliance;
const DAY = 24 * 60 * 60 * 1000;
const t0 = new Date("2026-12-01T10:00:00.000Z");
const days = (n: number) => new Date(t0.getTime() + n * DAY);

function consent(over: Partial<ConsentState> & { id: string; channel: string }): ConsentState {
  return {
    purpose: "enquiry",
    basis: "enquiry",
    expiresAt: days(7),
    withdrawnAt: null,
    ...over,
  };
}

describe("relationship bases (MASTER-PLAN §3.1)", () => {
  it("gives an enquiry 7 days, an application 3 months and a relationship no fixed expiry", () => {
    expect(basisExpiry("enquiry", t0, settings)).toEqual(days(7));
    expect(basisExpiry("application", t0, settings)).toEqual(days(90));
    expect(basisExpiry("relationship", t0, settings)).toBeNull();
  });

  it("uses the durations from settings, so the lawyer's answer needs no code change", () => {
    expect(basisExpiry("enquiry", t0, { ...settings, enquiryDays: 3 })).toEqual(days(3));
  });
});

describe("a website enquiry (§3.5)", () => {
  it("Phone call grants team call and AI call on an enquiry basis, nothing else", () => {
    const plan = planEnquiry({ choice: "phone", updates: false, at: t0 }, [], settings);
    expect(plan.create.map((c) => c.channel).sort()).toEqual(["ai_call", "call"]);
    expect(plan.create.every((c) => c.basis === "enquiry")).toBe(true);
    expect(plan.create.every((c) => c.expiresAt?.getTime() === days(7).getTime())).toBe(true);
  });

  it("WhatsApp and Email grant only their own channel", () => {
    expect(
      planEnquiry({ choice: "whatsapp", updates: false, at: t0 }, [], settings).create.map(
        (c) => c.channel,
      ),
    ).toEqual(["whatsapp"]);
    expect(
      planEnquiry({ choice: "email", updates: false, at: t0 }, [], settings).create.map(
        (c) => c.channel,
      ),
    ).toEqual(["email"]);
  });

  it("the updates box adds promotional email with no telecom basis and no expiry", () => {
    const plan = planEnquiry({ choice: "phone", updates: true, at: t0 }, [], settings);
    const promo = plan.create.find((c) => c.purpose === "promotional");
    expect(promo).toEqual({
      channel: "email",
      purpose: "promotional",
      basis: null,
      basisStartedAt: null,
      expiresAt: null,
    });
  });

  it("a repeat form adds the newly chosen channel and renews the existing enquiry consents", () => {
    const existing = [consent({ id: "c1", channel: "whatsapp", expiresAt: days(2) })];
    const plan = planEnquiry({ choice: "phone", updates: false, at: days(1) }, existing, settings);
    expect(plan.create.map((c) => c.channel).sort()).toEqual(["ai_call", "call"]);
    expect(plan.renew).toEqual([{ id: "c1", expiresAt: days(8) }]);
  });

  it("a repeat form for a channel already held renews it instead of duplicating it", () => {
    const existing = [consent({ id: "c1", channel: "email", expiresAt: days(3) })];
    const plan = planEnquiry({ choice: "email", updates: false, at: days(1) }, existing, settings);
    expect(plan.create).toEqual([]);
    expect(plan.renew).toEqual([{ id: "c1", expiresAt: days(8) }]);
  });

  it("never revives a withdrawn consent; the new choice creates a fresh one", () => {
    const existing = [consent({ id: "c1", channel: "email", withdrawnAt: t0 })];
    const plan = planEnquiry({ choice: "email", updates: false, at: days(1) }, existing, settings);
    expect(plan.renew).toEqual([]);
    expect(plan.create.map((c) => c.channel)).toEqual(["email"]);
  });
});

describe("renewal by an inbound message (§3.1)", () => {
  it("extends only existing enquiry consents and never adds a channel", () => {
    const existing = [
      consent({ id: "wa", channel: "whatsapp", expiresAt: days(1) }),
      consent({ id: "expired", channel: "call", expiresAt: days(-2) }),
      consent({ id: "gone", channel: "email", withdrawnAt: t0 }),
      consent({
        id: "promo",
        channel: "email",
        purpose: "promotional",
        basis: null,
        expiresAt: null,
      }),
      consent({ id: "app", channel: "ai_call", basis: "application", expiresAt: days(80) }),
    ];
    const renewals = enquiryRenewals(existing, t0, settings);
    expect(renewals.map((r) => r.id).sort()).toEqual(["expired", "wa"]);
    expect(renewals.every((r) => r.expiresAt.getTime() === days(7).getTime())).toBe(true);
  });

  it("does not shorten a consent that already runs past the new window", () => {
    const existing = [consent({ id: "c1", channel: "call", expiresAt: days(10) })];
    expect(enquiryRenewals(existing, t0, settings)).toEqual([]);
  });
});

describe("stage-to-basis upgrades (§3.1)", () => {
  const live = [
    consent({ id: "call", channel: "call" }),
    consent({ id: "old", channel: "whatsapp", expiresAt: days(-1) }),
    consent({ id: "gone", channel: "email", withdrawnAt: t0 }),
  ];

  it("Proposal sent starts a 3-month application basis on live enquiry consents only", () => {
    expect(stageUpgrades("proposal_sent", live, t0, settings)).toEqual([
      { id: "call", basis: "application", expiresAt: days(90) },
    ]);
  });

  it("Won starts an existing relationship with no fixed expiry", () => {
    expect(stageUpgrades("won", live, t0, settings)).toEqual([
      { id: "call", basis: "relationship", expiresAt: null },
    ]);
  });

  it("never downgrades a longer basis", () => {
    const rel = [consent({ id: "r", channel: "call", basis: "relationship", expiresAt: null })];
    expect(stageUpgrades("proposal_sent", rel, t0, settings)).toEqual([]);
  });

  it("stages outside the mapping start nothing", () => {
    expect(stageUpgrades("discovery_booked", live, t0, settings)).toEqual([]);
  });
});

describe("consent badges", () => {
  it("shows the best state per channel", () => {
    const list = [
      consent({ id: "a", channel: "call", expiresAt: days(-1) }),
      consent({ id: "b", channel: "whatsapp", withdrawnAt: t0 }),
      consent({ id: "c", channel: "email" }),
    ];
    expect(channelStatus(list, "call", t0)).toBe("expired");
    expect(channelStatus(list, "whatsapp", t0)).toBe("withdrawn");
    expect(channelStatus(list, "email", t0)).toBe("active");
    expect(channelStatus(list, "ai_call", t0)).toBe("none");
  });
});
