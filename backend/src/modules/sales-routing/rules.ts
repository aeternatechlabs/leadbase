import { addDays, istDate, parseClock } from "@leadbase/shared";
import type { HoursSettings } from "../settings/schema.js";

export const salesRoutingModes = ["one_person", "round_robin", "unassigned"] as const;
export type SalesRoutingMode = (typeof salesRoutingModes)[number];

export type RoutingCandidate = { id: string; eligible: boolean; onDuty: boolean };

export function selectAssignee(
  mode: SalesRoutingMode,
  orderedIds: readonly string[],
  candidates: readonly RoutingCandidate[],
  lastAssigneeId: string | null,
  excludeUserId?: string,
): string | null {
  if (mode === "unassigned") return null;
  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const eligible = orderedIds.filter((id) => {
    const user = byId.get(id);
    return user?.eligible && id !== excludeUserId;
  });
  const onDuty = eligible.filter((id) => byId.get(id)?.onDuty);
  const pool = onDuty.length ? onDuty : eligible;
  if (!pool.length) return null;
  if (mode === "one_person") return pool[0] ?? null;
  const lastIndex = lastAssigneeId ? pool.indexOf(lastAssigneeId) : -1;
  return pool[(lastIndex + 1) % pool.length] ?? null;
}

type EffectiveProfile = { shiftStart: string; shiftEnd: string; workingDays: readonly number[] };

/** Adds SLA hours inside the overlap of workspace outbound hours and the effective staff shift. */
export function addWorkingHours(
  start: Date,
  hours: number,
  workspace: Pick<HoursSettings, "outbound" | "staffShift" | "holidays">,
  profile?: EffectiveProfile,
): Date {
  if (!Number.isInteger(hours) || hours < 1 || hours > 24)
    throw new Error("Working hours must be an integer from 1 to 24.");
  const shift = profile
    ? { start: profile.shiftStart, end: profile.shiftEnd, days: [...profile.workingDays] }
    : workspace.staffShift;
  const days = workspace.outbound.days.filter((day) => shift.days.includes(day));
  const open = Math.max(parseClock(workspace.outbound.start), parseClock(shift.start));
  const close = Math.min(parseClock(workspace.outbound.end), parseClock(shift.end));
  if (!days.length || open >= close)
    throw new Error("Outbound hours and the effective shift do not overlap.");

  let remaining = hours * 60;
  let day = istDate(start);
  let cursor = start;
  for (let searched = 0; searched < 370; searched++) {
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    if (days.includes(weekday) && !workspace.holidays.includes(day)) {
      const opensAt = new Date(
        `${day}T${String(Math.floor(open / 60)).padStart(2, "0")}:${String(open % 60).padStart(2, "0")}:00+05:30`,
      );
      const closesAt = new Date(
        `${day}T${String(Math.floor(close / 60)).padStart(2, "0")}:${String(close % 60).padStart(2, "0")}:00+05:30`,
      );
      const from = new Date(Math.max(cursor.getTime(), opensAt.getTime()));
      if (from < closesAt) {
        const available = Math.floor((closesAt.getTime() - from.getTime()) / 60_000);
        if (remaining <= available) return new Date(from.getTime() + remaining * 60_000);
        remaining -= available;
      }
    }
    day = addDays(day, 1);
    cursor = new Date(`${day}T00:00:00+05:30`);
  }
  throw new Error("No working deadline could be found within one year.");
}
