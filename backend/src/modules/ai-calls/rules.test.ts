import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifySarvamSignature } from "../../integrations/sarvam.js";
import { sarvamCallCostMicroInr } from "../budget/service.js";
import { defaultHours } from "../settings/schema.js";
import {
  attemptAllowed,
  campaignSchedule,
  isWithinOutboundHours,
  mapAttempt,
  nextAttemptAt,
  rejectionReason,
  transferAllowed,
  type RowFacts,
} from "./rules.js";

// Business rules for AI calls (MASTER-PLAN §3.1, §11.3, §16).

const rules = { maxAttempts: 2, hoursBetweenAttempts: 24 };
/** Monday 30 Nov 2026, 11:00 IST: inside the outbound hours. */
const monday11 = new Date("2026-11-30T05:30:00Z");
/** Sunday 29 Nov 2026, 11:00 IST: outbound calls are Monday–Saturday. */
const sunday11 = new Date("2026-11-29T05:30:00Z");
const HOUR = 60 * 60 * 1000;

const consent = (over: Partial<RowFacts["consents"][number]> = {}) => ({
  id: "c1",
  channel: "ai_call",
  purpose: "enquiry",
  basis: "enquiry",
  expiresAt: new Date(monday11.getTime() + 5 * 24 * HOUR),
  withdrawnAt: null,
  ...over,
});

const facts = (over: Partial<RowFacts> = {}): RowFacts => ({
  e164: "+919876543210",
  duplicate: false,
  realCustomersEnabled: true,
  isTestNumber: false,
  suppressed: false,
  prospect: false,
  consents: [consent()],
  attempts: 0,
  lastAttemptAt: null,
  withinOutboundHours: true,
  ...over,
});

describe("call-list validation (§11.3 step 2)", () => {
  it("accepts a consented number inside the hours", () => {
    expect(rejectionReason(facts(), monday11, rules)).toBeNull();
  });

  it("rejects an invalid number and a repeat in the same list", () => {
    expect(rejectionReason(facts({ e164: null }), monday11, rules)).toBe("invalid_number");
    expect(rejectionReason(facts({ duplicate: true }), monday11, rules)).toBe("duplicate");
  });

  it("uses the first failed check in blueprint order", () => {
    const blocked = facts({
      e164: "+12025550123",
      duplicate: true,
      suppressed: true,
      prospect: true,
      consents: [],
      withinOutboundHours: false,
      attempts: 2,
      realCustomersEnabled: false,
    });
    expect(rejectionReason(blocked, monday11, rules)).toBe("invalid_number");
    blocked.e164 = facts().e164;
    expect(rejectionReason(blocked, monday11, rules)).toBe("duplicate");
    blocked.duplicate = false;
    expect(rejectionReason(blocked, monday11, rules)).toBe("suppressed");
    blocked.suppressed = false;
    expect(rejectionReason(blocked, monday11, rules)).toBe("prospect");
    blocked.prospect = false;
    expect(rejectionReason(blocked, monday11, rules)).toBe("no_consent");
    blocked.consents = [consent({ channel: "call", basis: "relationship", expiresAt: null })];
    expect(rejectionReason(blocked, monday11, rules)).toBe("outside_hours");
    blocked.withinOutboundHours = true;
    expect(rejectionReason(blocked, monday11, rules)).toBe("attempt_limit");
    blocked.attempts = 0;
    expect(rejectionReason(blocked, monday11, rules)).toBe("real_customers_disabled");
    expect(rejectionReason(facts({ activeInAnotherCampaign: true }), monday11, rules)).toBe(
      "duplicate",
    );
  });

  it("rejects a suppressed number, even a listed test number", () => {
    expect(rejectionReason(facts({ suppressed: true }), monday11, rules)).toBe("suppressed");
    expect(rejectionReason(facts({ suppressed: true, isTestNumber: true }), monday11, rules)).toBe(
      "suppressed",
    );
  });

  it("rejects scraped prospects (§3.2)", () => {
    expect(rejectionReason(facts({ prospect: true }), monday11, rules)).toBe("prospect");
  });

  it("needs an ai_call consent whose basis is still valid (§3.1)", () => {
    const at = monday11;
    expect(rejectionReason(facts({ consents: [] }), at, rules)).toBe("no_consent");
    expect(
      rejectionReason(
        facts({ consents: [consent({ expiresAt: new Date(at.getTime() - 1) })] }),
        at,
        rules,
      ),
    ).toBe("no_consent");
    expect(
      rejectionReason(
        facts({ consents: [consent({ withdrawnAt: new Date(at.getTime() - HOUR) })] }),
        at,
        rules,
      ),
    ).toBe("no_consent");
    // A team-call consent is not an AI call consent.
    expect(rejectionReason(facts({ consents: [consent({ channel: "call" })] }), at, rules)).toBe(
      "no_consent",
    );
    // An existing relationship has no fixed expiry.
    expect(
      rejectionReason(
        facts({ consents: [consent({ basis: "relationship", expiresAt: null })] }),
        at,
        rules,
      ),
    ).toBeNull();
  });

  it("holds real customers to the outbound hours", () => {
    expect(rejectionReason(facts({ withinOutboundHours: false }), monday11, rules)).toBe(
      "outside_hours",
    );
  });

  it("lets listed test numbers ring outside the outbound hours (owner decision, §3.1)", () => {
    expect(
      rejectionReason(
        facts({ withinOutboundHours: false, isTestNumber: true, realCustomersEnabled: false }),
        sunday11,
        rules,
      ),
    ).toBeNull();
  });

  it("rejects real customers while 'AI calls to real customers' is off", () => {
    expect(rejectionReason(facts({ realCustomersEnabled: false }), monday11, rules)).toBe(
      "real_customers_disabled",
    );
    expect(
      rejectionReason(facts({ realCustomersEnabled: false, isTestNumber: true }), monday11, rules),
    ).toBeNull();
  });

  it("rejects a number at the attempt limit", () => {
    expect(rejectionReason(facts({ attempts: 2 }), monday11, rules)).toBe("attempt_limit");
  });
});

describe("attempt limits (§3.1)", () => {
  it("allows at most 2 attempts, at least 24 hours apart", () => {
    const now = monday11;
    expect(attemptAllowed(0, null, now, rules)).toBe(true);
    expect(attemptAllowed(1, new Date(now.getTime() - 23 * HOUR), now, rules)).toBe(false);
    expect(attemptAllowed(1, new Date(now.getTime() - 24 * HOUR), now, rules)).toBe(true);
    expect(attemptAllowed(2, new Date(now.getTime() - 48 * HOUR), now, rules)).toBe(false);
  });

  it("schedules the second attempt 24 hours later, and never a third", () => {
    const ends = new Date(monday11.getTime() + 72 * HOUR);
    expect(nextAttemptAt(1, monday11, ends, rules)).toEqual(
      new Date(monday11.getTime() + 24 * HOUR),
    );
    expect(nextAttemptAt(2, monday11, ends, rules)).toBeNull();
    // Not after the campaign ends.
    expect(nextAttemptAt(1, monday11, new Date(monday11.getTime() + 12 * HOUR), rules)).toBeNull();
  });
});

describe("calling hours (§2)", () => {
  it("follows the outbound hours, days and holidays", () => {
    expect(isWithinOutboundHours(defaultHours, monday11)).toBe(true);
    expect(isWithinOutboundHours(defaultHours, sunday11)).toBe(false);
    expect(isWithinOutboundHours(defaultHours, new Date("2026-11-30T14:00:00Z"))).toBe(false); // 19:30 IST
    expect(isWithinOutboundHours({ ...defaultHours, holidays: ["2026-11-30"] }, monday11)).toBe(
      false,
    );
  });

  it("sends Sarvam the outbound hours, except for test-only campaigns", () => {
    expect(campaignSchedule(false, defaultHours)).toEqual({
      allowed_start_time: "10:00",
      allowed_end_time: "19:00",
      allowed_days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
      timezone: "Asia/Kolkata",
    });
    expect(campaignSchedule(true, defaultHours).allowed_days).toHaveLength(7);
  });

  it("moves retries across Sundays and holidays, keeping an allowed Saturday slot", () => {
    const friday = new Date("2026-12-04T05:30:00Z");
    const saturday = new Date("2026-12-05T05:30:00Z");
    const monday = new Date("2026-12-07T04:30:00Z");
    const expires = new Date("2026-12-09T05:30:00Z");
    expect(nextAttemptAt(1, friday, expires, rules, defaultHours)).toEqual(saturday);
    expect(nextAttemptAt(1, saturday, expires, rules, defaultHours)).toEqual(monday);
    expect(
      nextAttemptAt(1, saturday, expires, rules, { ...defaultHours, holidays: ["2026-12-07"] }),
    ).toEqual(new Date("2026-12-08T04:30:00Z"));
    expect(nextAttemptAt(1, saturday, monday, rules, defaultHours)).toBeNull();
  });

  it("offers a transfer only in support hours with a number set", () => {
    expect(transferAllowed(defaultHours, { transferNumber: "+919676223939" }, monday11)).toBe(true);
    expect(transferAllowed(defaultHours, { transferNumber: null }, monday11)).toBe(false);
    // 23:00 IST is after support hours.
    expect(
      transferAllowed(
        defaultHours,
        { transferNumber: "+919676223939" },
        new Date("2026-11-30T17:30:00Z"),
      ),
    ).toBe(false);
  });
});

describe("outcome mapping (§11.3 steps 6–7)", () => {
  const connected = (outcome: string, transcript: { role: string; en_text: string }[] = []) => ({
    connectivity_status: "connected" as const,
    output_agent_variables: { outcome },
    final_agent_variables: null,
    interaction_transcript: transcript,
  });

  it("maps each outcome the agent reports", () => {
    expect(mapAttempt(connected("booked"))).toEqual({
      status: "connected",
      outcome: "booked",
      retryable: false,
    });
    expect(mapAttempt(connected("Not Interested")).outcome).toBe("not_interested");
    expect(mapAttempt(connected("something else")).outcome).toBeNull();
    expect(mapAttempt(connected("voicemail"))).toEqual({
      status: "voicemail",
      outcome: "voicemail",
      retryable: true,
    });
  });

  it("treats 'stop calling' in the transcript as opted out, whatever the agent said", () => {
    const r = mapAttempt(
      connected("not_interested", [
        { role: "agent", en_text: "Is this a good time?" },
        { role: "user", en_text: "Please stop calling me." },
      ]),
    );
    expect(r.outcome).toBe("opted_out");
  });

  it("does not read the agent's own words as a stop request", () => {
    const r = mapAttempt(
      connected("callback", [{ role: "agent", en_text: "Would you like us to stop calling you?" }]),
    );
    expect(r.outcome).toBe("callback");
  });

  it("lets unanswered calls and voicemail be retried, but not a conversation", () => {
    for (const s of ["no_answer", "busy", "failed"] as const)
      expect(
        mapAttempt({
          connectivity_status: s,
          output_agent_variables: null,
          final_agent_variables: null,
          interaction_transcript: null,
        }),
      ).toEqual({ status: s, outcome: null, retryable: true });
    expect(mapAttempt(connected("voicemail")).retryable).toBe(true);
    expect(mapAttempt(connected("callback")).retryable).toBe(false);
  });
});

describe("Sarvam signature (§4.3)", () => {
  const secret = "whsec_test_secret_0123456789";
  const body = Buffer.from('{"attempt_id":"a1"}');
  const now = 1_764_400_000_000;
  const ts = String(Math.floor(now / 1000));
  const sig = `sha256=${createHmac("sha256", secret).update(`${ts}.`).update(body).digest("hex")}`;

  it("accepts a fresh, correctly signed body", () => {
    expect(verifySarvamSignature(secret, sig, ts, body, now)).toBe(true);
  });

  it("rejects a wrong secret, a changed body, a missing header and a stale timestamp", () => {
    expect(verifySarvamSignature("whsec_other_secret_000000", sig, ts, body, now)).toBe(false);
    expect(verifySarvamSignature(secret, sig, ts, Buffer.from('{"attempt_id":"a2"}'), now)).toBe(
      false,
    );
    expect(verifySarvamSignature(secret, undefined, ts, body, now)).toBe(false);
    expect(verifySarvamSignature(secret, sig, ts, body, now + 6 * 60 * 1000)).toBe(false);
  });
});

describe("Sarvam cost (§19)", () => {
  it("charges ₹3.50 per started minute and ₹0.20 per started 30 s pulse; unanswered is free", () => {
    expect(sarvamCallCostMicroInr(null)).toBe(0);
    expect(sarvamCallCostMicroInr(0)).toBe(0);
    expect(sarvamCallCostMicroInr(30)).toBe(3_500_000 + 200_000);
    expect(sarvamCallCostMicroInr(61)).toBe(2 * 3_500_000 + 3 * 200_000);
    expect(sarvamCallCostMicroInr(300)).toBe(5 * 3_500_000 + 10 * 200_000);
  });
});
