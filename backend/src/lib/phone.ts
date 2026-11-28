import { parsePhoneNumberFromString } from "libphonenumber-js";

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

/** Lower-cased, trimmed email used for duplicate detection. */
export function emailKey(email: string | null | undefined): string | null {
  const key = email?.trim().toLowerCase();
  return key ? key : null;
}
