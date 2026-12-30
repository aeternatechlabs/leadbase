import { describe, expect, it } from "vitest";
import { defaultHours, defaultSourcing } from "../settings/schema.js";
import {
  APIFY_START_FEE_MICRO,
  actorInput,
  applyOutcome,
  canSetCallMode,
  decidePlace,
  effectiveCallMode,
  effectiveCapMicroUsd,
  estimateMicroUsd,
  fitPlacesPerTerm,
  maxPlacesForCap,
  runCostMicroUsd,
  isStale,
  isWithinProspectHours,
  isWorkingDay,
  workingDaysBetween,
  manualAllowed,
  phoneSearch,
  manualCallBlock,
  manualCallStatus,
  matchesWebsiteRule,
  placePhone,
  planDistribution,
  planSplit,
  prospectCallBlock,
  runBlock,
  websiteDomain,
  websiteRuleWhere,
  type KnownKeys,
  type ManualCallFacts,
  type ProspectCallFacts,
} from "./rules.js";

// Lead sourcing rules (MASTER-PLAN §3.1, §11.5; owner decision 1 Dec 2026).

const empty = (): KnownKeys => ({
  prospectPlaceIds: new Set(),
  prospectPhones: new Set(),
  prospectDomains: new Set(),
  contactPhones: new Set(),
  contactDomains: new Set(),
});

describe("phone normalisation", () => {
  it("normalises Indian numbers in Google's formats to E.164", () => {
    expect(placePhone({ phone: "080 4112 3456" })).toBe("+918041123456");
    expect(placePhone({ phone: "098450 12345" })).toBe("+919845012345");
    expect(placePhone({ phoneUnformatted: "+919845012345", phone: "x" })).toBe("+919845012345");
  });

  it("falls back to the formatted phone and rejects what is not a number", () => {
    expect(placePhone({ phoneUnformatted: "n/a", phone: "+91 98450 12345" })).toBe("+919845012345");
    expect(placePhone({ phone: "12" })).toBeNull();
    expect(placePhone({})).toBeNull();
  });

  it("reads the website domain without www or path", () => {
    expect(websiteDomain("https://www.Example.co.in/about")).toBe("example.co.in");
    expect(websiteDomain("example.com")).toBe("example.com");
    expect(websiteDomain("not a url")).toBeNull();
    expect(websiteDomain(null)).toBeNull();
  });

  it("gives no domain for a shared host, so it is not used for duplicates (5 Dec 2026)", () => {
    for (const w of [
      "https://www.facebook.com/cafe1",
      "https://m.facebook.com/cafe1",
      "instagram.com/cafe1",
      "https://wa.me/919845010001",
      "https://api.whatsapp.com/send?phone=91",
      "https://linktr.ee/cafe1",
      "https://www.justdial.com/Bangalore/Cafe",
      "https://sites.google.com/view/cafe1",
      "https://g.page/cafe1",
      "https://cafe1.business.site",
    ])
      expect(websiteDomain(w), w).toBeNull();
    // A business's own site that merely contains a shared name is still its own.
    expect(websiteDomain("https://notfacebook.com")).toBe("notfacebook.com");
  });

  it("puts a line's website rule into the query (5 Dec 2026)", () => {
    expect(websiteRuleWhere("any")).toEqual({});
    expect(websiteRuleWhere("without")).toEqual({ domain: null });
    expect(websiteRuleWhere("with")).toEqual({ domain: { not: null } });
    expect(matchesWebsiteRule(null, "without")).toBe(true);
    expect(matchesWebsiteRule("a.in", "without")).toBe(false);
    expect(matchesWebsiteRule(null, "with")).toBe(false);
    expect(matchesWebsiteRule("a.in", "any")).toBe(true);
  });

  it("treats Declined like Busy (5 Dec 2026)", () => {
    expect(applyOutcome("declined", 0, 3)).toMatchObject({
      status: "retry",
      unansweredAttempts: 1,
    });
    expect(applyOutcome("declined", 0, 3, "follow_up")).toMatchObject({ status: "follow_up" });
    expect(applyOutcome("declined", 2, 3)).toMatchObject({
      status: "closed",
      closedReason: "unreachable",
    });
    expect(manualCallStatus("declined")).toEqual({ status: "declined", connected: false });
  });

  it("splits evenly, fewest untouched first, ignoring limits (5 Dec 2026)", () => {
    const plan = planSplit(
      ["a", "b", "c", "d", "e"],
      [
        { id: "x", untouched: 3 },
        { id: "y", untouched: 0 },
      ],
    );
    const count = (id: string) => [...plan.values()].filter((v) => v === id).length;
    // y catches up to x first, then they alternate: x 1, y 4.
    expect(count("y")).toBe(4);
    expect(count("x")).toBe(1);
    expect(planSplit(["a"], [])).toEqual(new Map());
  });
});

describe("de-duplication (§11.5 step 3)", () => {
  const place = { title: "A" };
  const keys = { placeId: "p1", e164: "+919845012345", domain: "a.com" };

  it("drops closed places", () => {
    expect(decidePlace({ ...place, permanentlyClosed: true }, keys, empty(), new Set())).toEqual({
      action: "drop_closed",
    });
  });

  it("skips a place matching a contact's phone or website as an existing contact", () => {
    const k = empty();
    k.contactPhones.add("+919845012345");
    expect(decidePlace(place, keys, k, new Set()).action).toBe("existing_contact");
    const d = empty();
    d.contactDomains.add("a.com");
    expect(decidePlace(place, { ...keys, e164: "+919845099999" }, d, new Set()).action).toBe(
      "existing_contact",
    );
  });

  it("skips a prospect already stored on place ID, phone or domain", () => {
    for (const field of ["prospectPlaceIds", "prospectPhones", "prospectDomains"] as const) {
      const k = empty();
      k[field].add(
        field === "prospectPlaceIds" ? "p1" : field === "prospectPhones" ? keys.e164 : "a.com",
      );
      expect(decidePlace(place, keys, k, new Set()).action, field).toBe("duplicate");
    }
  });

  it("skips a place with no phone, after the closed check (11 Dec 2026)", () => {
    expect(decidePlace(place, { ...keys, e164: null }, empty(), new Set())).toEqual({
      action: "no_phone",
    });
    expect(
      decidePlace(
        { ...place, permanentlyClosed: true },
        { ...keys, e164: null },
        empty(),
        new Set(),
      ),
    ).toEqual({ action: "drop_closed" });
  });

  it("catches duplicates inside the same run", () => {
    const k = empty();
    expect(decidePlace(place, keys, k, new Set()).action).toBe("create");
    expect(decidePlace(place, { ...keys, placeId: "p2" }, k, new Set()).action).toBe("duplicate");
  });

  it("stores a suppressed phone as a prospect closed Do not contact", () => {
    expect(decidePlace(place, keys, empty(), new Set([keys.e164]))).toEqual({
      action: "create",
      suppressed: true,
    });
  });
});

describe("cost, charge cap and budget (§11.5 step 2)", () => {
  const search = {
    searchTerms: ["cafe", "clinic"],
    maxPlaces: 100,
    categories: ["Cafe"],
    website: "all",
    skipClosed: true,
    minRating: null,
  };

  it("estimates terms × max places × (price + filter price × filters) ÷ 1,000", () => {
    // 2 × 100 × ($4 + $1 × 2 filters) ÷ 1,000 = $1.20
    expect(estimateMicroUsd(search, defaultSourcing)).toBe(1_200_000);
    expect(
      estimateMicroUsd({ ...search, categories: [], skipClosed: false }, defaultSourcing),
    ).toBe(800_000);
  });

  it("sizes a manual run of 800 places at a $1 cap to what the cap pays for (11 Dec 2026)", () => {
    const plain = { ...search, searchTerms: ["cafe"], categories: [], skipClosed: false };
    const cap = effectiveCapMicroUsd(1);
    // $4 per 1,000 places: (950,000 − 7,000) ÷ 4,000 = 235 places, the start fee included.
    expect(maxPlacesForCap(cap, plain, defaultSourcing)).toBe(235);
    expect(fitPlacesPerTerm(800, cap, plain, defaultSourcing)).toBe(235);
    // Without the start fee the fit would be 237; the run never passes the cap.
    expect(runCostMicroUsd({ ...plain, maxPlaces: 235 }, defaultSourcing)).toBeLessThan(cap);
    expect(runCostMicroUsd({ ...plain, maxPlaces: 1 }, defaultSourcing)).toBe(
      4_000 + APIFY_START_FEE_MICRO,
    );
    // Two terms share the fit; a small run is left as asked.
    expect(fitPlacesPerTerm(800, cap, { ...plain, searchTerms: ["a", "b"] }, defaultSourcing)).toBe(
      117,
    );
    expect(fitPlacesPerTerm(50, cap, plain, defaultSourcing)).toBe(50);
    // Apify's $0.50 minimum applies below it.
    expect(effectiveCapMicroUsd(0.1)).toBe(500_000);
  });

  it("refuses a run once the monthly budget is reached or the cap would pass it", () => {
    const s = { monthlyBudgetUsd: 5, runCapUsd: 1 };
    expect(runBlock(0, s)).toBeNull();
    expect(runBlock(4_000_000, s)).toBeNull();
    expect(runBlock(4_500_000, s)).toBe("cap_exceeds_budget");
    expect(runBlock(5_000_000, s)).toBe("budget_reached");
  });

  it("keeps company-size enrichment at 0 while the switch is off", () => {
    const s = { ...search, enrichmentRecords: 10 };
    expect(actorInput(s, "Koramangala, Bengaluru", false).maximumLeadsEnrichmentRecords).toBe(0);
    expect(actorInput(s, "Koramangala, Bengaluru", true).maximumLeadsEnrichmentRecords).toBe(10);
    expect(actorInput(s, "Koramangala, Bengaluru", false).locationQuery).toBe(
      "Koramangala, Bengaluru",
    );
  });
});

describe("outcomes (§11.5 step 5)", () => {
  it("keeps Callback, Send info and Interested as follow-ups, each with a next-step task", () => {
    expect(applyOutcome("callback", 0, 3)).toMatchObject({ status: "follow_up", task: true });
    expect(applyOutcome("send_info", 0, 3)).toMatchObject({ status: "follow_up", task: true });
    // Interested always gets a next step, so it is never recycled away (owner decision, 4 Dec 2026).
    expect(applyOutcome("interested", 0, 3)).toMatchObject({
      status: "follow_up",
      qualifies: true,
      task: true,
    });
  });

  it("keeps a follow-up a follow-up when a later call goes unanswered", () => {
    expect(applyOutcome("no_answer", 0, 3, "follow_up")).toMatchObject({
      status: "follow_up",
      unansweredAttempts: 1,
    });
    expect(applyOutcome("busy", 2, 3, "follow_up")).toMatchObject({
      status: "closed",
      closedReason: "unreachable",
    });
  });

  it("drops a place that fails the website filter and names what a duplicate matched", () => {
    const k = {
      prospectPlaceIds: new Set(["p1"]),
      prospectPhones: new Set<string>(),
      prospectDomains: new Set<string>(),
      contactPhones: new Set<string>(),
      contactDomains: new Set<string>(),
    };
    const keys = { placeId: "p2", e164: "+919845088888", domain: null };
    // The filter reads the own-website domain, not the raw text (5 Dec 2026).
    expect(
      decidePlace({ website: "https://a.in" }, { ...keys, domain: "a.in" }, k, new Set(), "without")
        .action,
    ).toBe("website_filter");
    expect(decidePlace({ website: null }, keys, k, new Set(), "with").action).toBe(
      "website_filter",
    );
    // A social page is no own website: it passes "without" and fails "with".
    const fb = { website: "https://facebook.com/cafe" };
    const fbKeys = { ...keys, placeId: "p3", domain: websiteDomain(fb.website) };
    expect(decidePlace(fb, fbKeys, k, new Set(), "with").action).toBe("website_filter");
    expect(decidePlace(fb, fbKeys, k, new Set(), "without").action).toBe("create");
    // The line's rule wins over the search's option (owner decision, 11 Dec 2026).
    const own = { ...keys, placeId: "p4", e164: "+919845077777", domain: "own.in" };
    expect(decidePlace({}, own, k, new Set(), "all", "without").action).toBe("website_filter");
    expect(decidePlace({}, { ...own, domain: null }, k, new Set(), "all", "with").action).toBe(
      "website_filter",
    );
    // Only a line with rule "any" lets the search's option decide.
    expect(decidePlace({}, own, k, new Set(), "without", "any").action).toBe("website_filter");
    expect(decidePlace({}, own, k, new Set(), "all", "any").action).toBe("create");
    expect(decidePlace({}, { ...keys, placeId: "p1" }, k, new Set())).toEqual({
      action: "duplicate",
      matchedOn: "place",
    });
  });

  it("retries No answer and Busy, then closes as Unreachable", () => {
    expect(applyOutcome("no_answer", 0, 3)).toMatchObject({
      status: "retry",
      unansweredAttempts: 1,
    });
    expect(applyOutcome("busy", 1, 3)).toMatchObject({ status: "retry", unansweredAttempts: 2 });
    expect(applyOutcome("no_answer", 2, 3)).toMatchObject({
      status: "closed",
      closedReason: "unreachable",
    });
  });

  it("closes for good on Not interested, Wrong number and Do not contact", () => {
    expect(applyOutcome("not_interested", 0, 3).closedReason).toBe("not_interested");
    expect(applyOutcome("wrong_number", 0, 3).closedReason).toBe("wrong_number");
    expect(applyOutcome("do_not_contact", 0, 3)).toMatchObject({
      status: "closed",
      suppress: true,
    });
  });
});

describe("distribution (§11.5 step 5)", () => {
  const p = (
    id: string,
    line: string,
    extra: Partial<{ recycled: boolean; prev: string[] }> = {},
  ) => ({
    id,
    businessLineId: line,
    recycled: extra.recycled ?? false,
    previousOwnerIds: extra.prev ?? [],
  });

  it("tops each agent up to their limit, counting untouched prospects", () => {
    const plan = planDistribution(
      [
        { id: "a", lines: ["tech"], untouched: 18, limit: 20 },
        { id: "b", lines: ["tech"], untouched: 0, limit: 3 },
      ],
      Array.from({ length: 10 }, (_, i) => p(`p${String(i)}`, "tech")),
    );
    const count = (agent: string) => [...plan.values()].filter((v) => v === agent).length;
    expect(count("a")).toBe(2);
    expect(count("b")).toBe(3);
  });

  it("gives each agent prospects from their own lines only", () => {
    const plan = planDistribution(
      [
        { id: "a", lines: ["tech"], untouched: 0, limit: 5 },
        { id: "b", lines: ["study"], untouched: 0, limit: 5 },
      ],
      [p("t1", "tech"), p("s1", "study"), p("t2", "tech")],
    );
    expect(plan.get("t1")).toBe("a");
    expect(plan.get("t2")).toBe("a");
    expect(plan.get("s1")).toBe("b");
  });

  it("uses existing stock when a different match can fill an apparent shortage", () => {
    const eligible = [
      [3, 4],
      [1, 2],
      [2, 3],
      [1, 2, 4],
      [0, 3],
    ].map((ids) => new Set(ids.map(String)));
    const agents = eligible.map((ids, index) => ({
      id: String(index),
      lines: ["tech"],
      limit: 1,
      untouched: 0,
      matches: ({ id }: { id: string }) => ids.has(id),
    }));
    const pool = Array.from({ length: 5 }, (_, i) => p(String(i), "tech"));
    const plan = planDistribution(agents, pool);
    expect(plan.size).toBe(5);
    expect(new Set(plan.values()).size).toBe(5);
    for (const [prospect, agent] of plan) expect(eligible[Number(agent)]?.has(prospect)).toBe(true);
  });

  it("sends recycled prospects first, never to their previous owner", () => {
    const plan = planDistribution(
      [
        { id: "a", lines: ["tech"], untouched: 0, limit: 1 },
        { id: "b", lines: ["tech"], untouched: 0, limit: 1 },
      ],
      [p("new", "tech"), p("old", "tech", { recycled: true, prev: ["a"] })],
    );
    expect(plan.get("old")).toBe("b");
    expect(plan.get("new")).toBe("a");
  });

  it("goes round-robin, starting after the last agent served", () => {
    const agents = ["a", "b", "c"].map((id) => ({ id, lines: ["tech"], untouched: 0, limit: 5 }));
    const plan = planDistribution(agents, [p("1", "tech"), p("2", "tech"), p("3", "tech")], "a");
    expect([plan.get("1"), plan.get("2"), plan.get("3")]).toEqual(["b", "c", "a"]);
  });

  it("splits an agent's room evenly across their lines (11 Dec 2026)", () => {
    const two = [{ id: "a", lines: ["tech", "study"], untouched: 0, limit: 10 }];
    const pool = [
      ...Array.from({ length: 10 }, (_, i) => p(`t${String(i)}`, "tech")),
      ...Array.from({ length: 10 }, (_, i) => p(`s${String(i)}`, "study")),
    ];
    const lineOf = (plan: Map<string, string>, prefix: string) =>
      [...plan.keys()].filter((k) => k.startsWith(prefix)).length;
    const even = planDistribution(two, pool);
    expect([lineOf(even, "t"), lineOf(even, "s")]).toEqual([5, 5]);
    // One line has only 2: its unused room goes to the other line.
    const short = planDistribution(two, [...pool.slice(0, 10), p("s0", "study"), p("s1", "study")]);
    expect([lineOf(short, "s"), lineOf(short, "t")]).toEqual([2, 8]);
  });

  it("uses the employee's line priority for unused quota when several lines have stock", () => {
    const employee = {
      id: "a",
      lines: ["tech", "study", "payroll"],
      untouched: 0,
      limit: 4,
      quotas: new Map([
        ["tech", 1],
        ["study", 2],
        ["payroll", 1],
      ]),
    };
    const plan = planDistribution(
      [employee],
      [
        p("p1", "payroll"),
        p("p2", "payroll"),
        p("p3", "payroll"),
        p("t1", "tech"),
        p("t2", "tech"),
      ],
    );
    expect([...plan.keys()]).toEqual(["p1", "t1", "t2", "p2"]);
  });
});

describe("working days (owner decision, 11 Dec 2026)", () => {
  const hours = { ...defaultHours, holidays: ["2026-12-25"] };

  it("follows the outbound days and holidays in IST", () => {
    // Sunday 13 Dec 2026, 10:00 IST
    expect(isWorkingDay(hours, new Date("2026-12-13T04:30:00Z"))).toBe(false);
    // Christmas, a Friday, is a holiday
    expect(isWorkingDay(hours, new Date("2026-12-25T04:30:00Z"))).toBe(false);
    // Monday 14 Dec 2026, 10:00 IST
    expect(isWorkingDay(hours, new Date("2026-12-14T04:30:00Z"))).toBe(true);
    // Sunday 23:00 UTC is already Monday 04:30 IST
    expect(isWorkingDay(hours, new Date("2026-12-13T23:00:00Z"))).toBe(true);
  });

  it("counts working days after the first day, up to and including the last", () => {
    const friday = new Date("2026-12-11T05:00:00Z");
    // Saturday and Monday; Sunday is off.
    expect(workingDaysBetween(hours, friday, new Date("2026-12-14T12:00:00Z"))).toBe(2);
    expect(workingDaysBetween(hours, friday, friday)).toBe(0);
    // Christmas is skipped: 21–24 and 26 Dec are 5 working days after Saturday 19 Dec.
    expect(
      workingDaysBetween(hours, new Date("2026-12-19T05:00:00Z"), new Date("2026-12-26T05:00:00Z")),
    ).toBe(5);
    // Not stale after 2 working days with 3 set; stale after 3.
    expect(isStale(hours, friday, 3, new Date("2026-12-14T12:00:00Z"))).toBe(false);
    expect(isStale(hours, friday, 3, new Date("2026-12-15T12:00:00Z"))).toBe(true);
  });
});

describe("prospect call checks (§3.1 'Prospect calls')", () => {
  const ok: ProspectCallFacts = {
    e164: "+919845012345",
    suppressed: false,
    isTestNumber: false,
    prospectCallsOn: true,
    numberBlock: null,
    withinHours: true,
    attemptAllowed: true,
    agentHasMobile: true,
    vobizConfigured: true,
  };

  it("allows a call when every check passes, with no consent basis needed", () => {
    expect(prospectCallBlock(ok)).toBeNull();
  });

  it("blocks while the switch is off, without the 140 caller ID, or outside hours", () => {
    expect(prospectCallBlock({ ...ok, prospectCallsOn: false })).toBe("prospect_calls_off");
    expect(prospectCallBlock({ ...ok, numberBlock: "no_140_caller_id" })).toBe("no_140_caller_id");
    expect(prospectCallBlock({ ...ok, withinHours: false })).toBe("outside_prospect_hours");
  });

  it("blocks a suppressed number, even a test number", () => {
    expect(prospectCallBlock({ ...ok, suppressed: true })).toBe("suppressed");
    expect(prospectCallBlock({ ...ok, suppressed: true, isTestNumber: true })).toBe("suppressed");
  });

  it("lets a listed test number be called with the switch off and no 140 number", () => {
    expect(
      prospectCallBlock({
        ...ok,
        isTestNumber: true,
        prospectCallsOn: false,
        numberBlock: "no_140_caller_id",
        withinHours: false,
      }),
    ).toBeNull();
  });

  it("allows prospect calls throughout the configured outbound hours and staff shift", () => {
    const wide = {
      ...defaultHours,
      outbound: { days: [0, 1, 2, 3, 4, 5, 6], start: "07:00", end: "23:00" },
      staffShift: { days: [0, 1, 2, 3, 4, 5, 6], start: "08:30", end: "22:00" },
    };
    // Tuesday 1 Dec 2026. 08:30 IST = 03:00 UTC; 11:30 IST = 06:00 UTC.
    expect(isWithinProspectHours(wide, new Date("2026-12-01T02:59:00Z"))).toBe(false);
    expect(isWithinProspectHours(wide, new Date("2026-12-01T03:00:00Z"))).toBe(true);
    expect(isWithinProspectHours(wide, new Date("2026-12-01T06:00:00Z"))).toBe(true);
    // 21:30 IST = 16:00 UTC
    expect(isWithinProspectHours(wide, new Date("2026-12-01T16:00:00Z"))).toBe(true);
    expect(isWithinProspectHours(wide, new Date("2026-12-01T16:30:00Z"))).toBe(false);
    // The narrower outbound hours still apply: 19:30 IST is outside the default 10:00–19:00.
    expect(isWithinProspectHours(defaultHours, new Date("2026-12-01T14:00:00Z"))).toBe(false);
  });

  it("allows prospect calls after 17:00 when the staff shift extends to 19:00", () => {
    const hours = {
      ...defaultHours,
      staffShift: { ...defaultHours.staffShift, end: "19:00" },
    };
    expect(isWithinProspectHours(hours, new Date("2026-12-23T18:20:00+05:30"))).toBe(true);
    expect(isWithinProspectHours(hours, new Date("2026-12-23T19:00:00+05:30"))).toBe(false);
    expect(isWithinProspectHours(hours, new Date("2026-12-23T09:59:00+05:30"))).toBe(false);
    expect(isWithinProspectHours(hours, new Date("2026-12-27T18:20:00+05:30"))).toBe(false);
    expect(
      isWithinProspectHours(
        { ...hours, holidays: ["2026-12-23"] },
        new Date("2026-12-23T18:20:00+05:30"),
      ),
    ).toBe(false);
  });
});

describe("call modes (§11.5 step 11, §8)", () => {
  it("puts every agent in Manual while no calling provider is connected", () => {
    expect(effectiveCallMode("automatic", "automatic", false)).toBe("manual");
    expect(effectiveCallMode(null, "automatic", false)).toBe("manual");
  });

  it("uses the agent's own mode over the default once a provider is connected", () => {
    expect(effectiveCallMode(null, "manual", true)).toBe("manual");
    expect(effectiveCallMode(null, "automatic", true)).toBe("automatic");
    expect(effectiveCallMode("manual", "automatic", true)).toBe("manual");
    expect(effectiveCallMode("automatic", "manual", true)).toBe("automatic");
  });

  it("opens Manual to an Automatic agent only through the fallback, when a call fails", () => {
    expect(manualAllowed({ mode: "manual", manualFallback: false, automaticFailed: false })).toBe(
      true,
    );
    expect(manualAllowed({ mode: "automatic", manualFallback: true, automaticFailed: false })).toBe(
      false,
    );
    expect(manualAllowed({ mode: "automatic", manualFallback: true, automaticFailed: true })).toBe(
      true,
    );
    expect(manualAllowed({ mode: "automatic", manualFallback: false, automaticFailed: true })).toBe(
      false,
    );
  });

  it("lets managers set anyone, a team lead only their own team, and nobody themselves", () => {
    const manager = { id: "m", teamId: "t1", scope: "all" as const };
    const lead = { id: "l", teamId: "t1", scope: "team" as const };
    expect(canSetCallMode(manager, { id: "a", teamId: "t2" })).toBe(true);
    expect(canSetCallMode(manager, { id: "m", teamId: "t1" })).toBe(false);
    expect(canSetCallMode(lead, { id: "a", teamId: "t1" })).toBe(true);
    expect(canSetCallMode(lead, { id: "b", teamId: "t2" })).toBe(false);
    expect(canSetCallMode(lead, { id: "l", teamId: "t1" })).toBe(false);
    expect(
      canSetCallMode({ id: "x", teamId: null, scope: "team" }, { id: "a", teamId: null }),
    ).toBe(false);
    expect(canSetCallMode({ id: "a", teamId: "t1", scope: null }, { id: "b", teamId: "t1" })).toBe(
      false,
    );
  });
});

describe("Manual prospect call checks (§3.1 'Manual prospect calls')", () => {
  const ok: ManualCallFacts = {
    e164: "+919845012345",
    suppressed: false,
    isTestNumber: false,
    manualProspectCallsOn: true,
    withinHours: true,
    attemptAllowed: true,
  };

  it("needs no 140 number and no Prospect calls switch", () => {
    expect(manualCallBlock(ok)).toBeNull();
  });

  it("blocks while Manual prospect calls is off, even for a test number", () => {
    expect(manualCallBlock({ ...ok, manualProspectCallsOn: false })).toBe(
      "manual_prospect_calls_off",
    );
    expect(manualCallBlock({ ...ok, manualProspectCallsOn: false, isTestNumber: true })).toBe(
      "manual_prospect_calls_off",
    );
  });

  it("blocks a suppressed number, outside the hours and at the attempt limit", () => {
    expect(manualCallBlock({ ...ok, suppressed: true })).toBe("suppressed");
    expect(manualCallBlock({ ...ok, withinHours: false })).toBe("outside_prospect_hours");
    expect(manualCallBlock({ ...ok, attemptAllowed: false })).toBe("attempt_limit");
    expect(manualCallBlock({ ...ok, e164: null })).toBe("invalid_number");
  });

  it("exempts a listed test number from the hours only", () => {
    expect(manualCallBlock({ ...ok, isTestNumber: true, withinHours: false })).toBeNull();
    expect(manualCallBlock({ ...ok, isTestNumber: true, attemptAllowed: false })).toBe(
      "attempt_limit",
    );
  });

  it("counts No answer and Busy as unanswered attempts and the rest as connected", () => {
    expect(manualCallStatus("no_answer")).toEqual({ status: "no_answer", connected: false });
    expect(manualCallStatus("busy")).toEqual({ status: "busy", connected: false });
    expect(manualCallStatus("interested")).toEqual({ status: "completed", connected: true });
    expect(manualCallStatus("wrong_number")).toEqual({ status: "completed", connected: true });
  });
});

describe("phoneSearch", () => {
  it("finds the same number however it is typed", () => {
    expect(phoneSearch("098450 12345")).toEqual(["9845012345", "919845012345"]);
    expect(phoneSearch("98450 12345")).toEqual(["9845012345", "919845012345"]);
    expect(phoneSearch("+91 98450 12345")).toEqual(["919845012345"]);
    expect(phoneSearch("91 98450 12345")).toEqual(["919845012345"]);
  });

  it("ignores text with fewer than 4 digits", () => {
    expect(phoneSearch("Cafe 12")).toEqual([]);
  });
});
