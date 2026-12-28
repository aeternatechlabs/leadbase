import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  audioKind,
  vobizSignatureV1,
  vobizSignatureV3,
  verifyVobizSignature,
} from "../../integrations/vobiz.js";
import { isWithinOutboundHours } from "../ai-calls/rules.js";
import { defaultHours } from "../settings/schema.js";
import {
  callBlock,
  chooseCallerNumber,
  dialStatus,
  hasCallBasis,
  noticeLanguage,
  numberSeries,
  promotionalNumberBlock,
  recordingPlan,
  teamAttemptAllowed,
  xmlEscape,
  type CallFacts,
} from "./rules.js";

// Calling numbers (OUTREACH-BLUEPRINT §2.2, §2.3).
describe("which number a call uses (§2.2)", () => {
  const ORDINARY = "+918064264631";
  const N140 = "+911401234567";

  it("blocks a promotional call with no 140 number while the switch is off, with the reason", () => {
    expect(
      chooseCallerNumber({
        purpose: "promotional",
        ordinary: ORDINARY,
        number140: null,
        ordinaryAllowed: false,
      }),
    ).toEqual({ callerId: null, series: "140", block: "no_140_caller_id" });
  });

  it("uses the ordinary number for a promotional call when the switch is on", () => {
    expect(
      chooseCallerNumber({
        purpose: "promotional",
        ordinary: ORDINARY,
        number140: null,
        ordinaryAllowed: true,
      }),
    ).toEqual({ callerId: ORDINARY, series: "ordinary", block: null });
  });

  it("uses the 140 number for a promotional call once one is set, switch on or off", () => {
    for (const ordinaryAllowed of [false, true])
      expect(
        chooseCallerNumber({
          purpose: "promotional",
          ordinary: ORDINARY,
          number140: N140,
          ordinaryAllowed,
        }),
      ).toEqual({ callerId: N140, series: "140", block: null });
  });

  it("always uses the ordinary number for a service call", () => {
    for (const number140 of [null, N140])
      for (const ordinaryAllowed of [false, true])
        expect(
          chooseCallerNumber({
            purpose: "service",
            ordinary: ORDINARY,
            number140,
            ordinaryAllowed,
          }),
        ).toEqual({ callerId: ORDINARY, series: "ordinary", block: null });
    expect(
      chooseCallerNumber({
        purpose: "service",
        ordinary: null,
        number140: N140,
        ordinaryAllowed: true,
      }).block,
    ).toBe("vobiz_not_configured");
  });
});

describe("protecting ordinary numbers (§2.3)", () => {
  it("stops promotional calls at the daily cap", () => {
    expect(promotionalNumberBlock({ attempts: 199, connected: 50, cap: 200 })).toBeNull();
    expect(promotionalNumberBlock({ attempts: 200, connected: 50, cap: 200 })).toBe(
      "promotional_cap_reached",
    );
    expect(promotionalNumberBlock({ attempts: 0, connected: 0, cap: 0 })).toBe(
      "promotional_cap_reached",
    );
  });

  it("pauses after at least 30 attempts with fewer than 5% connected", () => {
    expect(promotionalNumberBlock({ attempts: 29, connected: 0, cap: 200 })).toBeNull();
    expect(promotionalNumberBlock({ attempts: 30, connected: 1, cap: 200 })).toBe(
      "promotional_paused",
    );
    // 2 of 40 is exactly 5%, so it is not below the threshold.
    expect(promotionalNumberBlock({ attempts: 40, connected: 2, cap: 200 })).toBeNull();
  });
});

// Team dialer rules (MASTER-PLAN §3.1, §3.4, §11.4, §16): the recording decision, the number
// series guard, consent and suppression, calling hours and Vobiz signatures.

const NOW = new Date("2026-11-30T05:30:00Z"); // Monday 11:00 IST
const SUNDAY = new Date("2026-11-29T05:30:00Z"); // Sunday 11:00 IST
const DAY = 24 * 60 * 60 * 1000;

const ok: CallFacts = {
  e164: "+919626940318",
  suppressed: false,
  coldLead: false,
  hasBasis: true,
  isTestNumber: true,
  realCustomersEnabled: false,
  withinOutboundHours: true,
  attemptAllowed: true,
  agentHasMobile: true,
  vobizConfigured: true,
};

describe("recording decision (§11.4 step 3)", () => {
  const plan = (over: Partial<Parameters<typeof recordingPlan>[0]>) =>
    recordingPlan({
      doNotRecord: false,
      recordAll: false,
      rule: "agent",
      defaultOn: false,
      ...over,
    });

  it("Do not record overrides every other rule, including Record all and Always", () => {
    expect(plan({ doNotRecord: true, recordAll: true, rule: "always" })).toEqual({
      startOn: false,
      control: false,
      reason: "do_not_record",
    });
    expect(plan({ doNotRecord: true, rule: "agent", defaultOn: true }).control).toBe(false);
  });

  it("Record all records every call and offers no Stop", () => {
    expect(plan({ recordAll: true, rule: "never" })).toEqual({
      startOn: true,
      control: false,
      reason: "record_all",
    });
  });

  it("Always records with no control; Never does not record", () => {
    expect(plan({ rule: "always" })).toMatchObject({ startOn: true, control: false });
    expect(plan({ rule: "never" })).toMatchObject({ startOn: false, control: false });
  });

  it("Agent decides starts with its default and lets the agent Record/Stop", () => {
    expect(plan({ rule: "agent", defaultOn: true })).toEqual({
      startOn: true,
      control: true,
      reason: "agent_on",
    });
    expect(plan({ rule: "agent", defaultOn: false })).toEqual({
      startOn: false,
      control: true,
      reason: "agent_off",
    });
  });

  it("a per-call choice overrides the call type while contact and global rules stay in force", () => {
    expect(plan({ rule: "never", preference: "record" })).toMatchObject({
      startOn: true,
      reason: "call_on",
    });
    expect(plan({ rule: "always", preference: "skip" })).toMatchObject({
      startOn: false,
      reason: "call_off",
    });
    expect(plan({ recordAll: true, preference: "skip" }).reason).toBe("record_all");
    expect(plan({ doNotRecord: true, preference: "record" }).reason).toBe("do_not_record");
  });
});

describe("number-series guard (§3.1)", () => {
  it("enquiry follow-ups and clients use the ordinary DID", () => {
    expect(numberSeries({ coldLead: false })).toEqual({ series: "ordinary", block: null });
  });

  it("cold leads need the 140 series and stay blocked", () => {
    expect(numberSeries({ coldLead: true })).toEqual({ series: "140", block: "cold_lead" });
    expect(callBlock({ ...ok, coldLead: true })).toBe("cold_lead");
  });
});

describe("relationship basis (§3.1)", () => {
  const consent = (over: Partial<{ expiresAt: Date | null; withdrawnAt: Date | null }> = {}) => ({
    id: "c1",
    channel: "call",
    purpose: "enquiry",
    basis: "enquiry",
    expiresAt: new Date(NOW.getTime() + DAY),
    withdrawnAt: null,
    ...over,
  });
  const basis = (over: Partial<Parameters<typeof hasCallBasis>[0]>) =>
    hasCallBasis(
      { existingClient: false, consents: [], lastInboundCallAt: null, enquiryDays: 7, ...over },
      NOW,
    );

  it("an existing client always has a basis", () => {
    expect(basis({ existingClient: true })).toBe(true);
  });

  it("a live phone-call consent is a basis; expired or withdrawn is not", () => {
    expect(basis({ consents: [consent()] })).toBe(true);
    expect(basis({ consents: [consent({ expiresAt: new Date(NOW.getTime() - 1) })] })).toBe(false);
    expect(basis({ consents: [consent({ withdrawnAt: NOW })] })).toBe(false);
  });

  it("an inbound call allows a call back within the enquiry period", () => {
    expect(basis({ lastInboundCallAt: new Date(NOW.getTime() - 6 * DAY) })).toBe(true);
    expect(basis({ lastInboundCallAt: new Date(NOW.getTime() - 8 * DAY) })).toBe(false);
  });

  it("no basis blocks the call", () => {
    expect(callBlock({ ...ok, hasBasis: false })).toBe("no_basis");
  });
});

describe("call checks (§11.4 step 2)", () => {
  it("a listed test number with every check met can be called", () => {
    expect(callBlock(ok)).toBeNull();
  });

  it("suppression blocks before anything else, test numbers included", () => {
    expect(callBlock({ ...ok, suppressed: true })).toBe("suppressed");
  });

  it("promotional call types need recorded phone promotion consent", () => {
    expect(callBlock({ ...ok, isTestNumber: false, promotionalCall: true })).toBe(
      "no_promotional_consent",
    );
    expect(
      callBlock({ ...ok, isTestNumber: false, promotionalCall: true, promotionalConsent: true }),
    ).toBe("real_customers_disabled");
  });

  it("real customers are blocked while the switch is off", () => {
    expect(callBlock({ ...ok, isTestNumber: false })).toBe("real_customers_disabled");
    expect(callBlock({ ...ok, isTestNumber: false, realCustomersEnabled: true })).toBeNull();
  });

  it("real customers stay inside the outbound hours; listed test numbers are exempt", () => {
    const real = { ...ok, isTestNumber: false, realCustomersEnabled: true };
    expect(callBlock({ ...real, withinOutboundHours: false })).toBe("outside_hours");
    expect(callBlock({ ...ok, withinOutboundHours: false })).toBeNull();
  });

  it("the outbound hours are Monday–Saturday 10:00–19:00 IST", () => {
    expect(isWithinOutboundHours(defaultHours, NOW)).toBe(true);
    expect(isWithinOutboundHours(defaultHours, SUNDAY)).toBe(false);
    expect(isWithinOutboundHours(defaultHours, new Date("2026-11-30T14:00:00Z"))).toBe(false);
  });

  it("an agent without a mobile, or no Vobiz, cannot call", () => {
    expect(callBlock({ ...ok, agentHasMobile: false })).toBe("no_agent_mobile");
    expect(callBlock({ ...ok, vobizConfigured: false })).toBe("vobiz_not_configured");
  });

  it("no more than 2 unanswered attempts in 24 hours (§3.1)", () => {
    const rules = { maxAttempts: 2, hoursBetweenAttempts: 24 };
    const recent = new Date(NOW.getTime() - 60 * 60 * 1000);
    expect(teamAttemptAllowed([recent], NOW, rules)).toBe(true);
    expect(teamAttemptAllowed([recent, recent], NOW, rules)).toBe(false);
    expect(teamAttemptAllowed([new Date(NOW.getTime() - 25 * 60 * 60 * 1000)], NOW, rules)).toBe(
      true,
    );
    expect(callBlock({ ...ok, attemptAllowed: false })).toBe("attempt_limit");
  });
});

describe("notice, XML and Dial results", () => {
  it("the notice plays in Hindi or Kannada, else English", () => {
    expect(noticeLanguage("kn")).toBe("kn");
    expect(noticeLanguage("hi")).toBe("hi");
    expect(noticeLanguage("ta")).toBe("en");
    expect(noticeLanguage(null)).toBe("en");
  });

  it("escapes XML so a value cannot break the call flow", () => {
    expect(xmlEscape(`a&b<c>"d'`)).toBe("a&amp;b&lt;c&gt;&quot;d&apos;");
  });

  it("maps Vobiz Dial results", () => {
    expect(dialStatus("completed")).toBe("completed");
    expect(dialStatus("no-answer")).toBe("no_answer");
    expect(dialStatus("busy")).toBe("busy");
    expect(dialStatus("failed")).toBe("failed");
  });

  it("reads the audio container from its bytes, not its name", () => {
    expect(audioKind(Buffer.from("RIFF0000WAVE")).ext).toBe("wav");
    expect(audioKind(Buffer.from([0xff, 0xe3, 0x00])).ext).toBe("mp3");
    expect(audioKind(Buffer.from("ID3")).ext).toBe("mp3");
    expect(() => audioKind(Buffer.from("<html>"))).toThrow();
  });
});

describe("Vobiz signatures (§4.3)", () => {
  const token = "test-vobiz-auth-token-0123456789";
  const url = "https://dev-api.aeternatechlabs.com/webhooks/vobiz/hangup?step=1";
  const params: [string, string][] = [
    ["CallUUID", "abc"],
    ["Event", "Hangup"],
  ];
  const nonce = "12345678901234567890";
  const headers = {
    v1: vobizSignatureV1(url, params, token),
    v3: vobizSignatureV3(url, nonce, token),
    nonce,
  };

  it("V3 signs the base URL (no query) and the nonce, as Vobiz documents", () => {
    const expected = createHmac("sha256", token)
      .update(`https://dev-api.aeternatechlabs.com/webhooks/vobiz/hangup.${nonce}`)
      .digest("base64");
    expect(vobizSignatureV3(url, nonce, token)).toBe(expected);
  });

  it("V1 signs the base URL and the params sorted by name, joined with &", () => {
    const expected = createHmac("sha1", token)
      .update("https://dev-api.aeternatechlabs.com/webhooks/vobiz/hangupCallUUID=abc&Event=Hangup")
      .digest("base64");
    expect(vobizSignatureV1(url, params, token)).toBe(expected);
  });

  it("accepts a correctly signed callback", () => {
    expect(verifyVobizSignature({ url, params, headers, authToken: token })).toBe(true);
  });

  it("V1 covers the parameters: a changed value fails", () => {
    const tampered: [string, string][] = [
      ["CallUUID", "abc"],
      ["Event", "Answer"],
    ];
    expect(verifyVobizSignature({ url, params: tampered, headers, authToken: token })).toBe(false);
  });

  it("parameter order does not matter for V1", () => {
    expect(
      verifyVobizSignature({ url, params: [...params].reverse(), headers, authToken: token }),
    ).toBe(true);
  });

  it("fails closed: a wrong key, a missing header or a bad nonce", () => {
    expect(verifyVobizSignature({ url, params, headers, authToken: "another-token-000000" })).toBe(
      false,
    );
    expect(
      verifyVobizSignature({
        url,
        params,
        headers: { ...headers, v3: undefined },
        authToken: token,
      }),
    ).toBe(false);
    expect(
      verifyVobizSignature({
        url,
        params,
        headers: { ...headers, v1: undefined },
        authToken: token,
      }),
    ).toBe(false);
    expect(
      verifyVobizSignature({
        url,
        params,
        headers: { ...headers, nonce: "abc" },
        authToken: token,
      }),
    ).toBe(false);
  });

  it("a different URL fails", () => {
    expect(
      verifyVobizSignature({
        url: "https://evil.example.com/webhooks/vobiz/hangup",
        params,
        headers,
        authToken: token,
      }),
    ).toBe(false);
  });
});
