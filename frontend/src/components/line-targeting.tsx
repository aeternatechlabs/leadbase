"use client";

import {
  districtsByState,
  states,
  websiteRuleLabels,
  websiteRules,
  type LineShare,
  type WebsiteRule,
} from "@leadbase/shared";
import {
  ChipToggle,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@leadbase/ui";
import { useId, useState } from "react";
import type { BusinessLine } from "@/lib/sourcing-api";

type StateCode = keyof typeof states;
const stateCodes = Object.keys(states) as StateCode[];

function targetingSummary(
  share: LineShare,
  line: Pick<BusinessLine, "industries" | "websiteRule"> | undefined,
) {
  const where = share.states.length
    ? share.states
        .map((s) =>
          s.districts.length ? `${s.districts.join(", ")} (${states[s.code]})` : states[s.code],
        )
        .join("; ")
    : "Any location";
  const what = share.industryIds.length
    ? share.industryIds
        .map((id) => line?.industries.find((i) => i.id === id)?.name ?? id)
        .join(", ")
    : "All industries";
  return `${where} · ${what}`;
}

/** One line's targeting (§3.4): states or districts, industries, extra keywords and website. */
export function LineTargeting({
  share,
  line,
  onChange,
  showKeywords = true,
}: {
  share: LineShare;
  line: Pick<BusinessLine, "industries" | "websiteRule"> | undefined;
  onChange: (next: LineShare) => void;
  showKeywords?: boolean;
}) {
  const id = useId();
  const chosen = new Map(share.states.map((s) => [s.code, s]));
  const [keywords, setKeywords] = useState(share.keywords.join(", "));

  function toggleState(code: StateCode) {
    onChange({
      ...share,
      states: chosen.has(code)
        ? share.states.filter((s) => s.code !== code)
        : [...share.states, { code, districts: [] }],
    });
  }
  function toggleDistrict(code: StateCode, district: string) {
    onChange({
      ...share,
      states: share.states.map((s) =>
        s.code !== code
          ? s
          : {
              ...s,
              districts: s.districts.includes(district)
                ? s.districts.filter((d) => d !== district)
                : [...s.districts, district],
            },
      ),
    });
  }

  return (
    <details className="rounded-input border border-border px-3 py-2">
      <summary className="cursor-pointer py-1 text-13 text-text-muted">
        <span className="font-medium text-text">Targeting:</span> {targetingSummary(share, line)}
      </summary>
      <div className="grid gap-4 pb-2 pt-3">
        <div className="grid gap-2">
          <p className="text-sm font-medium text-text">States</p>
          <p className="text-13 text-text-muted">
            None chosen means any location. A city is chosen through its district.
          </p>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="States">
            {stateCodes.map((code) => (
              <ChipToggle key={code} on={chosen.has(code)} onClick={() => toggleState(code)}>
                {states[code]}
              </ChipToggle>
            ))}
          </div>
        </div>
        {share.states.map((s) => {
          const list = districtsByState[s.code] ?? [];
          return (
            <div key={s.code} className="grid gap-2">
              <p className="text-sm font-medium text-text">
                {states[s.code]}: {s.districts.length ? "chosen districts" : "whole state"}
              </p>
              {list.length ? (
                <div
                  className="flex flex-wrap gap-1.5"
                  role="group"
                  aria-label={`Districts in ${states[s.code]}`}
                >
                  {list.map((d) => (
                    <ChipToggle
                      key={d}
                      on={s.districts.includes(d)}
                      onClick={() => toggleDistrict(s.code, d)}
                    >
                      {d}
                    </ChipToggle>
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
        <div className="grid gap-2">
          <p className="text-sm font-medium text-text">Industries</p>
          {line?.industries.length ? (
            <>
              <p className="text-13 text-text-muted">None chosen means all industries.</p>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Industries">
                {line.industries.map((i) => {
                  const on = share.industryIds.includes(i.id);
                  return (
                    <ChipToggle
                      key={i.id}
                      on={on}
                      onClick={() =>
                        onChange({
                          ...share,
                          industryIds: on
                            ? share.industryIds.filter((x) => x !== i.id)
                            : [...share.industryIds, i.id],
                        })
                      }
                    >
                      {i.name}
                    </ChipToggle>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="text-13 text-text-muted">
              This line has no industries yet, so all industries are used. Add them in Settings →
              Lead sourcing → Business lines.
            </p>
          )}
        </div>
        {showKeywords ? (
          <Field id={`${id}-kw`} label="Extra keywords" optional hint="Comma separated">
            <Input
              id={`${id}-kw`}
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              onBlur={() =>
                onChange({
                  ...share,
                  keywords: [
                    ...new Set(
                      keywords
                        .split(",")
                        .map((k) => k.trim())
                        .filter(Boolean),
                    ),
                  ].slice(0, 20),
                })
              }
              aria-describedby={`${id}-kw-hint`}
            />
          </Field>
        ) : null}
        <Field id={`${id}-web`} label="Website">
          <Select
            value={share.website ?? "line"}
            onValueChange={(v) =>
              onChange({ ...share, website: v === "line" ? null : (v as WebsiteRule) })
            }
          >
            <SelectTrigger id={`${id}-web`} className="w-full max-w-72">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="line">
                Line&apos;s rule ({websiteRuleLabels[line?.websiteRule ?? "any"]})
              </SelectItem>
              {websiteRules.map((r) => (
                <SelectItem key={r} value={r}>
                  {websiteRuleLabels[r]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
    </details>
  );
}
