import type { NetworkAdapter, Status } from "../modules/sourcing/research.js";
import { phoneType } from "../lib/phone.js";
export function twilio(
  sid: string,
  token: string,
  unitMicro: number,
  transport = fetch,
): NetworkAdapter {
  const supports = (number: string) => number.startsWith("+91") && phoneType(number) === "mobile";
  return {
    provider: "Twilio",
    unitMicro,
    supports,
    async check(number) {
      if (!supports(number)) throw Error("Unsupported mobile");
      const response = await transport(
        "https://lookups.twilio.com/v2/PhoneNumbers/" +
          encodeURIComponent(number) +
          "?Fields=line_status",
        {
          headers: { Authorization: "Basic " + Buffer.from(sid + ":" + token).toString("base64") },
          redirect: "error",
          signal: AbortSignal.timeout(8000),
        },
      );
      if (!response.ok) throw Error("Line status unavailable");
      const body = (await response.json()) as {
        phone_number?: string;
        valid?: boolean;
        line_status?: { status?: string; error_code?: number | null } | null;
      };
      if (body.phone_number !== number || body.line_status?.error_code)
        throw Error("Unconfirmed lookup");
      const mapping = new Map<string, Status>([
        ["active", "active"],
        ["inactive", "inactive"],
        ["reachable", "reachable"],
        ["unreachable", "temporary"],
        ["unknown", "unknown"],
      ]);
      return {
        status:
          body.valid === false
            ? "invalid"
            : (mapping.get(body.line_status?.status?.toLowerCase() ?? "") ?? "unknown"),
        chargedMicro: unitMicro,
      };
    },
  };
}
