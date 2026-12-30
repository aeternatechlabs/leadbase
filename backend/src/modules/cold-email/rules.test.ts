import { describe, it, expect } from "vitest";
import { chooseAddress, allowance, render, shouldPause } from "./rules.js";
import { parseReply } from "./transport.js";

describe("O5 address eligibility", () => {
  const before = new Date("2027-05-12T18:29:59Z");
  const after = new Date(+before + 1000);
  const mx = () => Promise.resolve([{ exchange: "mx.example.in", priority: 10 }]);
  const choose = (emails: string[], now = before, allowed = false) =>
    chooseAddress("www.example.in", emails, allowed, now, mx);
  it("uses the website domain, prefers general addresses, and skips free mail and domains without MX", async () => {
    expect(await choose(["amy@example.in", "info@badexample.in", "hello@example.in"])).toBe(
      "hello@example.in",
    );
    expect(await choose(["info@example.in.net", "info@gmail.com"])).toBeNull();
    expect(await chooseAddress("gmail.com", ["info@gmail.com"], true, before, mx)).toBeNull();
    expect(
      await chooseAddress("example.in", ["info@example.in"], true, before, () =>
        Promise.resolve([]),
      ),
    ).toBeNull();
  });
  it("switches the named rule at IST midnight and honours the approved override", async () => {
    expect(await choose(["amy@example.in"])).toBe("amy@example.in");
    expect(await choose(["amy@example.in"], after)).toBeNull();
    expect(await choose(["amy@example.in"], after, true)).toBe("amy@example.in");
    expect(await choose(["sales@example.in"], after)).toBe("sales@example.in");
  });
});
it("ramps weekly by IST day up to each cap", () => {
  const date = (day: number) => new Date(Date.UTC(2026, 11, day, 6));
  expect([1, 7, 8, 15, 22, 29, 36, 50].map((d) => allowance(date(1), 30, date(d)))).toEqual([
    5, 5, 10, 15, 20, 25, 30, 30,
  ]);
  expect(allowance(date(1), 17, date(30))).toBe(17);
});
it("pauses only above 3% after 20 sends", () => {
  expect(shouldPause(19, 2)).toBe(false);
  expect(shouldPause(20, 1)).toBe(true);
  expect(shouldPause(100, 3)).toBe(false);
  expect(shouldPause(100, 4)).toBe(true);
});
describe("recorded reply classification", () => {
  it.each([
    ["Out of office", "Back next week", "automatic"],
    ["Re: Follow-up", "Unsubscribe please", "unsubscribe"],
    ["Remove me", "Thanks", "unsubscribe"],
    ["Report domain: example.in", "DMARC aggregate report", "dmarc"],
    ["Re: DMARC setup", "Yes, could you send pricing for our DMARC setup?", "reply"],
    ["Re: Plans", "Yes, please call me.\n> unsubscribe", "reply"],
    [
      "Delivery status notification",
      "Status: 5.1.1\nFinal-Recipient: rfc822; info@example.in",
      "bounce",
    ],
    ["Re: Follow-up", "Stop contacting us", "stop"],
  ])("%s — %s", async (subject, body, expected) => {
    const msg = await parseReply(
      Buffer.from("From: info@example.in\r\nSubject: " + subject + "\r\n\r\n" + body),
    );
    expect(msg.type).toBe(expected);
  });
});
describe("campaign personalization", () => {
  const prospect = {
    name: "Example Works",
    category: "Healthcare",
    area: "Pune",
    district: "Pune District",
  };
  it("uses the named greeting only with verified person data and a personal inbox", () => {
    const p = { ...prospect, contactName: "Asha Rao", verified: true };
    expect(render("{{greeting}}", p, "Aeterna", "asha@example.in")).toBe("Hello Asha,");
    expect(render("{{greeting}}", p, "Aeterna", "info@example.in")).toBe(
      "Hello Example Works team,",
    );
    expect(render("{{greeting}}", { ...p, verified: false }, "Aeterna", "asha@example.in")).toBe(
      "Hello Example Works team,",
    );
    expect(render("{{greeting}}", { ...prospect, name: "Unnamed place" }, "Aeterna")).toBe(
      "Hello,",
    );
  });

  it("uses the prospect's stored area for the city variable", () => {
    expect(render("{{city}}", prospect, "Asha Rao")).toBe("Pune");
  });
  it("falls back to district when the stored area is empty", () => {
    expect(render("{{city}}", { ...prospect, area: " " }, "Asha Rao")).toBe("Pune District");
  });
});
