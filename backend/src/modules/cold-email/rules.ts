import { resolveMx } from "node:dns/promises";
import { getDomain } from "tldts";
import { z } from "zod";
import { lineShareSchema } from "@leadbase/shared";
import { istWeekday } from "../sourcing/rules.js";
import { istDay } from "../whatsapp/rules.js";

const general = ["info", "contact", "hello", "sales", "office", "admin", "enquiry"];
const free = new Set([
  "gmail.com",
  "googlemail.com",
  "hotmail.com",
  "yahoo.com",
  "yahoo.co.in",
  "yahoo.in",
  "outlook.com",
  "outlook.in",
  "live.com",
  "msn.com",
  "icloud.com",
  "proton.me",
  "protonmail.com",
  "aol.com",
  "rediffmail.com",
  "zoho.com",
  "mail.com",
  "yandex.com",
  "gmx.com",
  "fastmail.com",
  "hey.com",
  "me.com",
  "ymail.com",
  "rocketmail.com",
  "hotmail.co.uk",
  "live.in",
]);
export function eligible(address: string, domain: string | null, namedAllowed: boolean, now: Date) {
  const [local, host] = address.toLowerCase().split("@");
  if (!host || !domain || !z.email().safeParse(address).success) return false;
  const root = getDomain(host, { allowPrivateDomains: true });
  if (!root || free.has(root) || root !== getDomain(domain, { allowPrivateDomains: true }))
    return false;
  return general.includes(local ?? "") || istDay(now) < "2027-05-13" || namedAllowed;
}

export async function chooseAddress(
  domain: string | null,
  emails: unknown,
  namedAllowed: boolean,
  now: Date,
  mx = resolveMx,
) {
  if (!Array.isArray(emails)) return null;
  const addresses = emails
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim().toLowerCase())
    .filter((v) => eligible(v, domain, namedAllowed, now));
  const checked = new Set<string>();
  for (const address of addresses.sort(
    (a, b) =>
      Number(general.includes(b.split("@")[0] ?? "")) -
      Number(general.includes(a.split("@")[0] ?? "")),
  )) {
    const host = address.slice(address.indexOf("@") + 1);
    if (checked.has(host)) continue;
    checked.add(host);
    try {
      if ((await mx(host)).some((r) => r.exchange && r.exchange !== ".")) return address;
    } catch (error) {
      if (!["ENOTFOUND", "ENODATA"].includes((error as NodeJS.ErrnoException).code ?? ""))
        throw error;
    }
  }
  return null;
}

export const dayMs = 86400000;
export function allowance(start: Date, cap: number, now: Date) {
  const days = (Date.parse(istDay(now)) - Date.parse(istDay(start))) / dayMs;
  return Math.max(0, Math.min(cap, 5 * (1 + Math.floor(days / 7))));
}
export function shouldPause(sends: number, bounces: number) {
  return sends >= 20 && bounces * 100 > sends * 3;
}
export function inWindow(
  s: { startMinute: number; endMinute: number; weekdays: number[] },
  holidays: string[],
  now: Date,
) {
  const local = new Date(+now + 330 * 60000);
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  return (
    s.weekdays.includes(istWeekday(now)) &&
    !holidays.includes(istDay(now)) &&
    minute >= s.startMinute &&
    minute < s.endMinute
  );
}
export const plain = (s: string) =>
  !s.includes("\0") &&
  !/(?:https?:|www\.|mailto:|\b[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b|<[^>]*>|\r(?!\n))/i.test(s);
const template = z
  .string()
  .trim()
  .min(1)
  .max(5000)
  .refine(
    (v) =>
      plain(v) &&
      !/[{}]/.test(
        v.replace(/{{(?:business_name|category|city|sender_first_name|greeting)}}/g, ""),
      ),
    "Use plain text and supported variables only.",
  );
export const stepsSchema = z
  .array(z.object({ day: z.number().int().min(0).max(28), body: template }))
  .min(1)
  .max(3)
  .refine(
    (steps) =>
      steps.every((s, i) =>
        i === 0
          ? s.day === 0
          : s.day > (steps[i - 1]?.day ?? 0) && s.day - (steps[i - 1]?.day ?? 0) <= 14,
      ),
    "Start on day 0 and leave 1–14 days between steps.",
  );
export const campaignSchema = z.object({
  name: z.string().trim().min(1).max(100),
  businessLineId: z.string().min(1),
  targets: lineShareSchema.shape.states,
  industryIds: lineShareSchema.shape.industryIds,
  dailyNew: z.number().int().min(0).max(500),
  subject: template.pipe(
    z
      .string()
      .max(160)
      .regex(/^[^\r\n]+$/),
  ),
  steps: stepsSchema,
  status: z.enum(["draft", "active", "paused"]),
});
export type CampaignInput = z.infer<typeof campaignSchema>;
export function matches(
  p: {
    businessLineId: string;
    stateCode: string | null;
    district: string | null;
    industryId: string | null;
  },
  c: Pick<CampaignInput, "businessLineId" | "industryIds"> & { targets: unknown },
) {
  const states = campaignSchema.shape.targets.parse(c.targets);
  return (
    p.businessLineId === c.businessLineId &&
    (!c.industryIds.length || (p.industryId && c.industryIds.includes(p.industryId))) &&
    (!states.length ||
      states.some(
        (t) =>
          t.code === p.stateCode &&
          (!t.districts.length || (p.district && t.districts.includes(p.district))),
      ))
  );
}
export function render(
  source: string,
  p: {
    name: string;
    contactName?: string | null;
    verified?: boolean;
    category: string | null;
    area: string | null;
    district: string | null;
  },
  sender: string,
  address?: string,
) {
  const contact = p.verified ? p.contactName?.trim().split(/\s+/)[0] : null;
  const local = address?.toLowerCase().split("@")[0];
  const business = p.name.trim();
  const team =
    business && !/^(unnamed place|unknown|n\/?a|-)$/i.test(business) ? business + " team" : null;
  const firstName =
    contact &&
    /^[\p{L}\p{M}][\p{L}\p{M}'\u2019-]+$/u.test(contact) &&
    local &&
    !general.includes(local)
      ? contact
      : null;
  const greetedName = firstName ?? team;
  const values: Record<string, string> = {
    greeting: greetedName ? "Hello " + greetedName + "," : "Hello,",
    business_name: p.name,
    category: p.category ?? "",
    city: p.area?.trim() || p.district || "",
    sender_first_name: sender.split(/\s+/)[0] ?? "",
  };
  return source.replace(/{{(\w+)}}/g, (_, key: string) =>
    (values[key] ?? "").replace(/[\r\n]/g, " "),
  );
}
export function classify(input: { subject: string; text: string; auto: string; report: string }) {
  if (/^(?:report domain:|dmarc (?:aggregate|failure|report)\b)/i.test(input.subject.trim()))
    return "dmarc";
  if (/^Status:\s*5\.\d+\.\d+/im.test(input.report)) return "bounce";
  if (
    /delivery-status|delivery (?:status|failure)|undeliverable/i.test(
      input.report + " " + input.subject,
    )
  )
    return "automatic";
  if (
    (input.auto && input.auto.toLowerCase() !== "no") ||
    /out of (?:the )?office|automatic reply|auto[- ]?reply|on vacation/i.test(
      input.subject + " " + (input.text.trim().split(/\r?\n/)[0] ?? ""),
    )
  )
    return "automatic";
  const first = input.subject + " " + (input.text.trim().split(/\r?\n/)[0] ?? "");
  // Check the request before quoted campaign text, including our own opt-out footer.
  if (/stop contacting (?:us|me)|do not contact/i.test(first)) return "stop";
  if (/\bunsubscribe\b|remove me|opt out|stop emailing/i.test(first)) return "unsubscribe";
  return "reply";
}
