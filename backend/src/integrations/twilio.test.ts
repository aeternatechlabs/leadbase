import { expect, it, vi } from "vitest";
import { twilio } from "./twilio.js";
it("checks only supported mobiles and never retries uncertain charges", async () => {
  const number = "+919876543210";
  const transport = vi.fn(() =>
    Promise.resolve(
      Response.json({ phone_number: number, valid: true, line_status: { status: "Unreachable" } }),
    ),
  );
  const api = twilio("fixture", "fixture", 7000, transport);
  await expect(api.check("invalid", "x")).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
  expect(await api.check(number, "x")).toEqual({ status: "temporary", chargedMicro: 7000 });
  transport.mockResolvedValueOnce(new Response(null, { status: 429 }));
  await expect(api.check(number, "x")).rejects.toThrow();
  expect(transport).toHaveBeenCalledTimes(2);
});
