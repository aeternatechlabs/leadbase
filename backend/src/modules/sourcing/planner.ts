import {
  districtsByState,
  type Industry,
  type LineShare,
  type WebsiteRule,
  type states,
} from "@leadbase/shared";
import { matchesTargeting } from "./allocation.js";
import type { PoolProspect } from "./rules.js";

const DAY_MS = 24 * 60 * 60 * 1000;

export type PlannerEmployee = {
  id: string;
  teamId: string | null;
  lines: LineShare[];
};

export type PlannerProspect = PoolProspect & {
  operation: string;
  status: string;
};

/** The complete human-operation matching rule from OUTREACH-BLUEPRINT §3.6. */
export function matchesEmployee(
  employee: PlannerEmployee,
  prospect: PlannerProspect,
  rules: Map<string, WebsiteRule>,
): boolean {
  if (prospect.operation !== "human" || prospect.status !== "pool") return false;
  if (prospect.previousOwnerIds.includes(employee.id)) return false;
  const line = employee.lines.find((item) => item.lineId === prospect.businessLineId);
  if (!line) return false;
  return matchesTargeting(
    {
      stateCode: prospect.stateCode ?? null,
      district: prospect.district ?? null,
      industryId: prospect.industryId ?? null,
      domain: prospect.domain ?? null,
    },
    line,
    rules.get(line.lineId) ?? "any",
  );
}

export function shortageWithBuffer(shortage: number, percent: number): number {
  return Math.ceil(Math.max(0, shortage) * (1 + Math.max(0, percent) / 100));
}

export type CellHistory = {
  lastSearchedAt: Date | null;
  nextSearchPlaces?: number | null;
  restUntil: Date | null;
  interested: number;
  usablePlaces: number;
  placesFound: number;
};

export function cellAvailability(
  history: CellHistory | null,
  now: Date,
  cooldownDays = 90,
): "available" | "cooldown" | "exhausted" {
  if (history?.restUntil && history.restUntil > now) return "exhausted";
  if (
    !history?.nextSearchPlaces &&
    history?.lastSearchedAt &&
    now.getTime() - history.lastSearchedAt.getTime() < cooldownDays * DAY_MS
  )
    return "cooldown";
  return "available";
}

export function shouldRestCell(uniquePlaces: number, placesFound: number, threshold = 0.2) {
  return placesFound > 0 && uniquePlaces / placesFound < threshold;
}

export function nextSearchDepth(
  hasContinuation: boolean,
  requested: number,
  found: number,
  usable: number,
  target: number,
  maximum: number,
) {
  // A result that reached the requested depth only proves coverage to that depth.
  // Try one deeper search, and keep the cooldown when the deeper run completes.
  return !hasContinuation &&
    requested > 0 &&
    found >= requested &&
    usable < target &&
    requested < maximum
    ? Math.min(maximum, requested * 2)
    : null;
}

export function usableRate(history: Pick<CellHistory, "usablePlaces" | "placesFound"> | null) {
  return history?.placesFound
    ? Math.max(0.05, Math.min(1, history.usablePlaces / history.placesFound))
    : 0.6;
}

export function cellKey(lineId: string, industryId: string, stateCode: string, district: string) {
  return [lineId, industryId, stateCode, district]
    .map((value) => value.trim().toLowerCase())
    .join(":");
}

export type SearchCell = {
  key: string;
  lineId: string;
  industry: Industry;
  stateCode: string;
  district: string;
  employeeIds: string[];
  employeeTargets: Record<string, number>;
  keywords: string[];
  target: number;
};

type EmployeeShortage = {
  employee: PlannerEmployee;
  byLine: Map<string, number>;
};

/**
 * Turns only employee shortages into shared line × industry × district cells. Whole-state and
 * unrestricted targeting expand through the generated O2 district table; targeting is never
 * relaxed. Overlapping employees contribute to the same key, so a place is bought once.
 */
export function buildSearchCells(
  shortages: EmployeeShortage[],
  catalogues: Map<string, Industry[]>,
  bufferPercent: number,
  availableKey: (key: string) => boolean = () => true,
  concentrate = false,
): SearchCell[] {
  const cells = new Map<string, SearchCell>();
  for (const { employee, byLine } of shortages) {
    for (const line of employee.lines) {
      const shortage = byLine.get(line.lineId) ?? 0;
      if (shortage <= 0) continue;
      const catalogue = catalogues.get(line.lineId) ?? [];
      const industries = line.industryIds.length
        ? catalogue.filter((industry) => line.industryIds.includes(industry.id))
        : catalogue;
      if (!industries.length) continue;
      const stateTargets = line.states.length
        ? line.states
        : (Object.keys(districtsByState) as (keyof typeof states)[]).map((code) => ({
            code,
            districts: [] as string[],
          }));
      const locations = stateTargets.flatMap((state) =>
        (state.districts.length ? state.districts : (districtsByState[state.code] ?? [])).map(
          (district) => ({ stateCode: state.code, district }),
        ),
      );
      if (!locations.length) continue;
      const options = industries
        .flatMap((industry) => locations.map((location) => ({ industry, ...location })))
        .filter((option) =>
          availableKey(cellKey(line.lineId, option.industry.id, option.stateCode, option.district)),
        );
      const target = shortageWithBuffer(shortage, bufferPercent);
      for (let index = 0; index < target; index++) {
        const option = options[concentrate ? 0 : index % options.length];
        if (!option) break;
        const key = cellKey(line.lineId, option.industry.id, option.stateCode, option.district);
        const current = cells.get(key);
        if (current) {
          current.target++;
          current.employeeTargets[employee.id] = (current.employeeTargets[employee.id] ?? 0) + 1;
          if (!current.employeeIds.includes(employee.id)) current.employeeIds.push(employee.id);
          for (const keyword of line.keywords)
            if (!current.keywords.includes(keyword)) current.keywords.push(keyword);
        } else {
          cells.set(key, {
            key,
            lineId: line.lineId,
            industry: option.industry,
            stateCode: option.stateCode,
            district: option.district,
            employeeIds: [employee.id],
            employeeTargets: { [employee.id]: 1 },
            keywords: [...new Set([...option.industry.keywords, ...line.keywords])],
            target: 1,
          });
        }
      }
    }
  }
  return [...cells.values()];
}

/** Cells that have produced interested prospects are considered first. */
export function rankCells<T extends { key: string }>(
  cells: T[],
  history: Map<string, Pick<CellHistory, "interested" | "usablePlaces" | "placesFound">>,
) {
  return [...cells].sort((a, b) => {
    const ah = history.get(a.key);
    const bh = history.get(b.key);
    const interested = (bh?.interested ?? 0) - (ah?.interested ?? 0);
    if (interested) return interested;
    const ar = usableRate(ah ?? null);
    const br = usableRate(bh ?? null);
    return br - ar || a.key.localeCompare(b.key);
  });
}
