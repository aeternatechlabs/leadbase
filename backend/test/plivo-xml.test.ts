import { describe, expect, it } from "vitest";
import {
  plivoConfirmNoticeXml,
  plivoDialXml,
  plivoHangupXml,
  plivoSpeakXml,
} from "../src/modules/dialer/plivo-xml.js";

describe("Plivo XML generation", () => {
  it("creates POST dial action and event callbacks for escaped numbers", () => {
    const xml = plivoDialXml({
      callerId: "+911234567890",
      numbers: ["+919876543210"],
      actionUrl: "https://api.example.test/dial?step=0&attempt=x",
      callbackUrl: "https://api.example.test/status",
      timeoutSec: 30,
      timeLimitSec: 3600,
    });
    expect(xml).toContain('method="POST"');
    expect(xml).toContain('callbackMethod="POST"');
    expect(xml).toContain("step=0&amp;attempt=x");
    expect(xml).toContain("<Number>+919876543210</Number>");
  });

  it("hangs up when no permitted destination is supplied", () => {
    expect(
      plivoDialXml({
        callerId: "+911234567890",
        numbers: [],
        actionUrl: "https://api.example.test/dial",
        callbackUrl: "https://api.example.test/status",
        timeoutSec: 30,
        timeLimitSec: 3600,
      }),
    ).toBe(plivoHangupXml());
  });

  it("escapes spoken content and constrains supported language values", () => {
    const xml = plivoSpeakXml("A&B <C>", "xx-XX");
    expect(xml).toContain('language="en-IN"');
    expect(xml).toContain("A&amp;B &lt;C&gt;");
  });

  it("requires the customer to confirm after hearing the recording notice", () => {
    const xml = plivoDialXml({
      callerId: "+911234567890",
      numbers: ["+919876543210"],
      actionUrl: "https://api.example.test/status",
      callbackUrl: "https://api.example.test/callback",
      confirmSoundUrl: "https://api.example.test/notice?attempt=abc&notice=en",
      timeoutSec: 30,
      timeLimitSec: 3600,
    });
    expect(xml).toContain('confirmKey="1"');
    expect(xml).toContain("confirmSound=");
    expect(xml).toContain("&amp;notice=en");
  });

  it("escapes the notice content returned to Plivo's confirmation prompt", () => {
    const xml = plivoConfirmNoticeXml({
      kind: "speak",
      text: "Quality & records <notice>",
      language: "hi",
    });
    expect(xml).toContain('language="hi"');
    expect(xml).toContain("Quality &amp; records &lt;notice&gt;");
    expect(xml).toContain("press 1 to continue");
  });
});
