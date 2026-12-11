import {
  leadSourceLabels,
  leadStageLabels,
  serviceName,
  type LeadSource,
  type LeadStage,
} from "@leadbase/shared";

const IST = "Asia/Kolkata";

export function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: IST }).format(
    new Date(value),
  );
}

export function formatDateTime(value: string | null): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: IST,
  }).format(new Date(value));
}

/** "+919886109955" → "+91 98861 09955". Other countries are shown as stored. */
export function formatPhone(e164: string | null): string {
  if (!e164) return "—";
  const m = /^\+91(\d{5})(\d{5})$/.exec(e164);
  return m ? `+91 ${m[1]} ${m[2]}` : e164;
}

export function formatRupees(paise: number | null): string {
  if (paise === null) return "—";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(paise / 100);
}

/** Any business line's stage key as words: "counselling_booked" → "Counselling booked". */
export const stageLabel = (s: string) =>
  leadStageLabels[s as LeadStage] ?? (s.charAt(0).toUpperCase() + s.slice(1)).replace(/_/g, " ");
export const sourceLabel = (s: string) => leadSourceLabels[s as LeadSource] ?? s;
export const servicesLabel = (slugs: string[]) =>
  slugs.length ? slugs.map(serviceName).join(", ") : "—";

/** A datetime-local input value (IST wall time) → ISO string with offset. */
export function fromLocalInput(value: string): string {
  return new Date(`${value}:00+05:30`).toISOString();
}

/** ISO string → datetime-local input value in IST. */
export function toLocalInput(iso: string | null): string {
  if (!iso) return "";
  const ist = new Date(new Date(iso).getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 16);
}

/** "5 minutes ago", "yesterday", "3 days ago"; older than a month shows the date. */
export function relativeTime(iso: string, now = new Date()): string {
  const sec = Math.round((new Date(iso).getTime() - now.getTime()) / 1000);
  const rtf = new Intl.RelativeTimeFormat("en-IN", { numeric: "auto" });
  const abs = Math.abs(sec);
  if (abs < 60) return rtf.format(sec, "second");
  if (abs < 3600) return rtf.format(Math.round(sec / 60), "minute");
  if (abs < 86_400) return rtf.format(Math.round(sec / 3600), "hour");
  if (abs < 30 * 86_400) return rtf.format(Math.round(sec / 86_400), "day");
  return formatDate(iso);
}

/** A relative due label for tasks: "Overdue", "Today 14:30", "Tomorrow", or the date. */
export function dueLabel(iso: string, now = new Date()): { text: string; overdue: boolean } {
  const due = new Date(iso);
  const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: IST }).format(d);
  const time = new Intl.DateTimeFormat("en-IN", { timeStyle: "short", timeZone: IST }).format(due);
  if (due.getTime() < now.getTime())
    return { text: `Overdue · ${formatDateTime(iso)}`, overdue: true };
  if (day(due) === day(now)) return { text: `Today ${time}`, overdue: false };
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  if (day(due) === day(tomorrow)) return { text: `Tomorrow ${time}`, overdue: false };
  return { text: formatDateTime(iso), overdue: false };
}
