import { parsePhoneNumberFromString } from "libphonenumber-js";
import { parsePhoneNumberFromString as parseWithTypes } from "libphonenumber-js/max";

/**
 * Normalises a phone number to E.164 (MASTER-PLAN §7). Numbers without a country code are read
 * as Indian. Returns null when the number is not a valid phone number.
 */
export function toE164(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const parsed = parsePhoneNumberFromString(trimmed, "IN");
  return parsed?.isValid() ? parsed.number : null;
}

/**
 * The kind of an E.164 number (owner decision, 4 Dec 2026). The full metadata is needed: the
 * default build cannot tell mobile from landline. Null when the number is not valid.
 */
export function phoneType(e164: string): "mobile" | "landline" | "toll_free" | "other" | null {
  const parsed = parseWithTypes(e164);
  if (!parsed?.isValid()) return null;
  switch (parsed.getType()) {
    case "MOBILE":
      return "mobile";
    case "FIXED_LINE":
      return "landline";
    case "TOLL_FREE":
      return "toll_free";
    default:
      return "other";
  }
}

/** Lower-cased, trimmed email used for duplicate detection. */
export function emailKey(email: string | null | undefined): string | null {
  const key = email?.trim().toLowerCase();
  return key ? key : null;
}
