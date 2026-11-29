import { describe, expect, it } from "vitest";
import { defaultAi, defaultHours, defaultWhatsapp } from "../settings/schema.js";
import {
  budgetState,
  decideHandoff,
  fillTemplate,
  isOptOut,
  isWindowOpen,
  isWithinHours,
  mentionsPrice,
  templateLanguageFor,
  templateProblems,
  windowExpiry,
} from "./rules.js";

const keywords = defaultWhatsapp.optOutKeywords;

describe("24-hour window (§3.3)", () => {
  const inbound = new Date("2026-11-30T10:00:00Z");

  it("is open for 24 hours after the customer's message and closed after", () => {
    const expires = windowExpiry(inbound);
    expect(isWindowOpen(expires, new Date("2026-12-01T09:59:59Z"))).toBe(true);
    expect(isWindowOpen(expires, new Date("2026-12-01T10:00:00Z"))).toBe(false);
  });

  it("is closed when the customer has never written", () => {
    expect(isWindowOpen(null, inbound)).toBe(false);
  });
});

describe("opt-out keywords (§3.2, §11.2)", () => {
  it.each([
    "STOP",
    "stop",
    " Stop. ",
    "unsubscribe",
    "बंद करो",
    "रोको",
    "ನಿಲ್ಲಿಸಿ",
    "stop messaging me",
  ])("treats %j as an opt-out", (text) => {
    expect(isOptOut(text, keywords)).toBe(true);
  });

  it.each([
    "don't stop",
    "When does the bus stop near your office? I want to visit tomorrow",
    "Can you build an app with a stop button?",
    "",
    null,
  ])("does not treat %j as an opt-out", (text) => {
    expect(isOptOut(text, keywords)).toBe(false);
  });
});

describe("support hours in IST", () => {
  it("is inside 09:30–22:00 IST and outside it", () => {
    // 04:00Z = 09:30 IST; 16:29Z = 21:59 IST; 16:30Z = 22:00 IST.
    expect(isWithinHours(defaultHours.support, new Date("2026-11-30T04:00:00Z"))).toBe(true);
    expect(isWithinHours(defaultHours.support, new Date("2026-11-30T16:29:00Z"))).toBe(true);
    expect(isWithinHours(defaultHours.support, new Date("2026-11-30T16:30:00Z"))).toBe(false);
    expect(isWithinHours(defaultHours.support, new Date("2026-11-30T03:59:00Z"))).toBe(false);
  });
});

describe("handoff decision (§11.2 step 6)", () => {
  const ok = { intent: "service_info", confidence: 0.9, handoff: false, handoffReason: null };

  it("lets a confident, in-scope reply through", () => {
    expect(decideHandoff(ok, defaultAi)).toEqual({ handoff: false });
  });

  it.each(["price", "negotiation", "complaint", "legal", "human_request"] as const)(
    "hands off a %s topic even when the model is confident",
    (intent) => {
      expect(decideHandoff({ ...ok, intent }, defaultAi)).toEqual({
        handoff: true,
        reason: intent,
      });
    },
  );

  it("hands off below the confidence threshold", () => {
    expect(decideHandoff({ ...ok, confidence: 0.69 }, defaultAi)).toEqual({
      handoff: true,
      reason: "low_confidence",
    });
    expect(decideHandoff({ ...ok, confidence: 0.7 }, defaultAi)).toEqual({ handoff: false });
  });

  it("hands off when the model asks, and maps unknown reasons to other", () => {
    expect(decideHandoff({ ...ok, handoff: true, handoffReason: "legal" }, defaultAi)).toEqual({
      handoff: true,
      reason: "legal",
    });
    expect(decideHandoff({ ...ok, handoff: true, handoffReason: "weird" }, defaultAi)).toEqual({
      handoff: true,
      reason: "other",
    });
  });
});

describe("price rule (§11.2 step 8)", () => {
  it.each(["It costs ₹50,000", "Around Rs 40000", "about 2 lakhs", "$500 per month", "INR 25000"])(
    "catches %j",
    (text) => {
      expect(mentionsPrice(text)).toBe(true);
    },
  );

  it("allows a reply about the written quote", () => {
    expect(
      mentionsPrice(
        "Our team sends a written scope and quote after a free discovery call, so you know the cost before work starts.",
      ),
    ).toBe(false);
  });
});

describe("templates", () => {
  it("uses the customer's language when a template exists, else English", () => {
    expect(templateLanguageFor("ta")).toBe("ta");
    expect(templateLanguageFor("ml")).toBe("en");
    expect(templateLanguageFor(null)).toBe("en");
  });

  it("follows Meta's body rules", () => {
    expect(
      templateProblems("Hi {{customer_name}}, thanks.", [
        { name: "customer_name", example: "Priya" },
      ]),
    ).toEqual([]);
    expect(
      templateProblems("{{customer_name}}, thanks.", [{ name: "customer_name", example: "P" }]),
    ).toContain("The body can't start or end with a variable.");
    expect(templateProblems("Hi {{1}}, thanks.", [])).toContain(
      "Use named variables like {{customer_name}}.",
    );
    expect(templateProblems("Hi {{customer_name}}, thanks.", [])).toContain(
      "Add a sample value for {{customer_name}}.",
    );
  });

  it("fills named variables", () => {
    expect(
      fillTemplate("Hi {{customer_name}} about {{service}}.", { customer_name: "Priya" }),
    ).toBe("Hi Priya about {{service}}.");
  });
});

describe("budget caps (§4.1)", () => {
  it("warns at 80% and stops at 100%", () => {
    expect(budgetState(79, 100)).toBe("ok");
    expect(budgetState(80, 100)).toBe("warn");
    expect(budgetState(100, 100)).toBe("exhausted");
    expect(budgetState(0, 0)).toBe("exhausted");
  });
});
