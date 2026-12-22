"use client";
import { useMe } from "@/lib/auth";
import { can } from "@leadbase/shared";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  bands,
  bandLabel,
  parseBand,
  languageLabels,
  languages,
  policySchema,
  strictSchema,
  type StrictSearch,
  type B2BPolicy,
  type TerritoryPolicy,
  type Language,
} from "@leadbase/shared";
import { Button, CheckLabel, Input, controlClass, toast } from "@leadbase/ui";
import { api } from "@/lib/api";
import { toastError } from "@/lib/admin-api";
import {
  useBusinessLines,
  useSourcingTeams,
  useSourcingAgents,
  useSearch,
  type SavedSearch,
  type RunDetail,
} from "@/lib/sourcing-api";
const path = "/api/sourcing/";
const usePolicy = () =>
  useQuery({ queryKey: ["sourcing", "b2b"], queryFn: () => api<B2BPolicy>(path + "b2b") });
const grid = "grid gap-x-6 gap-y-5 sm:grid-cols-2 text-sm";
const field = "flex min-w-0 flex-col gap-2 text-sm font-medium";
const select = controlClass;
const split = (s: string) =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
function Text({
  label,
  value,
  on,
  type = "text",
}: {
  label: string;
  value: string;
  on: (x: string) => void;
  type?: string;
}) {
  return (
    <label className={field}>
      {label}
      <Input type={type} value={value} onChange={(e) => on(e.target.value)} />
    </label>
  );
}
function NumberField({
  label,
  value,
  on,
}: {
  label: string;
  value: number;
  on: (x: number) => void;
}) {
  return (
    <label className={field}>
      {label}
      <Input
        type="number"
        step="any"
        min={0}
        value={value}
        onChange={(e) => on(Number(e.target.value))}
      />
    </label>
  );
}
function Toggle({ label, on, value }: { label: string; on: (x: boolean) => void; value: boolean }) {
  return (
    <CheckLabel className="hover:bg-subtle">
      <input type="checkbox" checked={value} onChange={(e) => on(e.target.checked)} />
      {label}
    </CheckLabel>
  );
}
function List({ label, value, on }: { label: string; value: string[]; on: (x: string[]) => void }) {
  return (
    <label className={field}>
      {label}
      <Input defaultValue={value.join(", ")} onChange={(e) => on(split(e.target.value))} />
    </label>
  );
}
function Options<T extends string>({
  label,
  values,
  value,
  on,
  names,
}: {
  label: string;
  values: readonly T[];
  value: T[];
  on: (x: T[]) => void;
  names?: Record<string, string>;
}) {
  return (
    <fieldset className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-x-5 gap-y-1">
      <legend className="mb-2 text-sm font-semibold">{label}</legend>
      {values.map((x) => (
        <Toggle
          key={x}
          label={names?.[x] ?? x}
          value={value.includes(x)}
          on={(yes) => on(yes ? [...value, x] : value.filter((v) => v !== x))}
        />
      ))}
    </fieldset>
  );
}
export function Languages({ value, on }: { value: Language[]; on: (x: Language[]) => void }) {
  return (
    <Options
      label="Working languages"
      values={languages}
      names={languageLabels}
      value={value}
      on={on}
    />
  );
}
function Catalogue({ p, change }: { p: B2BPolicy; change: (x: Partial<B2BPolicy>) => void }) {
  const agents = useSourcingAgents().data?.agents ?? [];
  const teams = useSourcingTeams().data?.teams ?? [],
    lines = useBusinessLines().data?.lines ?? [];
  const names = Object.fromEntries([...teams, ...lines].map((x) => [x.id, x.name]));
  return (
    <>
      <Options
        label="Teams receiving strict prospects only"
        values={teams.map((x) => x.id)}
        names={names}
        value={p.strictTeams}
        on={(strictTeams) => change({ strictTeams })}
      />
      {p.territories.map((t, i) => {
        const update = (patch: Partial<TerritoryPolicy>) =>
          change({
            territories: p.territories.map((a) => (a.id === t.id ? { ...a, ...patch } : a)),
          });
        return (
          <details key={t.id} className="border-t border-border py-2">
            <summary className="cursor-pointer font-medium">
              {t.city || "New territory"} {t.locality} · {t.active ? "Active" : "Inactive"}
            </summary>
            <div className="mt-3 flex flex-col gap-4">
              <div className={grid}>
                {(["country", "state", "city", "locality", "source"] as const).map((k) => (
                  <Text
                    key={k}
                    label={
                      k === "source"
                        ? "Evidence reference"
                        : k === "locality"
                          ? "Locality or postcode"
                          : k
                    }
                    value={t[k]}
                    on={(x) => update({ [k]: x })}
                  />
                ))}
                <List
                  label="City aliases"
                  value={t.aliases}
                  on={(aliases) => update({ aliases })}
                />
                <NumberField
                  label="Priority"
                  value={t.priority}
                  on={(priority) => update({ priority })}
                />
                <NumberField label="Daily rows" value={t.daily} on={(daily) => update({ daily })} />
                <NumberField
                  label="Monthly USD"
                  value={t.monthlyUsd}
                  on={(monthlyUsd) => update({ monthlyUsd })}
                />
              </div>
              <Options
                label="Allowed teams"
                names={names}
                values={teams.map((x) => x.id)}
                value={t.teams}
                on={(teams) => update({ teams })}
              />
              <Options
                label="Limit coverage to selected agents (empty allows all eligible agents)"
                names={Object.fromEntries(agents.map((a) => [a.id, a.name]))}
                values={agents
                  .filter((a) => t.teams.includes(a.team?.id ?? "") || t.agentIds?.includes(a.id))
                  .map((a) => a.id)}
                value={t.agentIds ?? []}
                on={(ids) => update({ agentIds: ids.length ? ids : undefined })}
              />
              <Options
                label="Business lines"
                names={names}
                values={lines.map((x) => x.id)}
                value={t.lines}
                on={(lines) => update({ lines })}
              />
              <Languages value={t.languages} on={(languages) => update({ languages })} />
              <span>Routing order · {t.languages.join(" → ")}</span>
              <Toggle
                label="Require all listed languages"
                value={t.bilingual}
                on={(bilingual) => update({ bilingual })}
              />
              <Toggle
                label="Approved territory"
                value={t.active}
                on={(active) => update({ active })}
              />
              <Button
                type="button"
                variant="secondary"
                onClick={() => change({ territories: p.territories.filter((_, j) => i !== j) })}
              >
                Remove territory
              </Button>
            </div>
          </details>
        );
      })}
      <Button
        type="button"
        variant="secondary"
        onClick={() =>
          change({
            territories: [
              ...p.territories,
              {
                id: crypto.randomUUID(),
                country: "India",
                state: "",
                city: "",
                source: "",
                locality: "",
                aliases: [],
                teams: [],
                lines: [],
                languages: [],
                priority: p.territories.length + 1,
                daily: 100,
                monthlyUsd: 5,
                active: false,
                bilingual: false,
              },
            ],
          })
        }
      >
        Add territory
      </Button>
    </>
  );
}
function Editor({ initial }: { initial: B2BPolicy }) {
  const [p, set] = useState(initial),
    [role, setRole] = useState("");
  const change = (x: Partial<B2BPolicy>) => set({ ...p, ...x });
  const qc = useQueryClient();
  async function save() {
    const result = policySchema.safeParse(p);
    if (!result.success) {
      const e = result.error.issues[0];
      toast.error(e?.path.join(" / ") + " " + e?.message);
      return;
    }
    try {
      await api(path + "b2b", { method: "PUT", body: p });
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      toast.success("Strict sourcing settings saved");
    } catch (e) {
      toastError(e);
    }
  }
  return (
    <div className="mt-4 flex flex-col gap-4 text-13">
      <Catalogue p={p} change={change} />
      <details>
        <summary className="cursor-pointer font-medium">Role aliases</summary>
        <div className={grid}>
          {Object.entries(p.aliases).map(([r, x]) => (
            <List
              key={r}
              label={r}
              value={x}
              on={(v) => change({ aliases: { ...p.aliases, [r]: v } })}
            />
          ))}
          <Text label="Additional decision maker" value={role} on={setRole} />
          <Button
            type="button"
            variant="secondary"
            disabled={!role.trim() || Object.hasOwn(p.aliases, role.trim())}
            onClick={() => {
              change({ aliases: { ...p.aliases, [role.trim()]: [] } });
              setRole("");
            }}
          >
            Add role
          </Button>
        </div>
      </details>
      <details>
        <summary className="cursor-pointer font-medium">
          Monthly budget and provider pricing
        </summary>
        <p className="my-2">
          Confirm your plan, included usage, exchange rate and event charges before approval.
          External spend and FX can change.
        </p>
        <div className={grid}>
          <Text label="Apify plan" value={p.plan} on={(plan) => change({ plan })} />
          <Text
            label="Prices checked"
            value={p.rateDate}
            type="date"
            on={(rateDate) => change({ rateDate })}
          />
          {(["inr", "fx", "subscription", "credits", "tax", "buffer"] as const).map((k, i) => (
            <NumberField
              key={k}
              label={
                [
                  "Monthly INR",
                  "INR per USD",
                  "Subscription USD",
                  "Included credits USD",
                  "Tax %",
                  "Safety buffer %",
                ][i] ?? k
              }
              value={p[k]}
              on={(x) => change({ [k]: x })}
            />
          ))}
        </div>
        {(["crafter", "b2bsearch"] as const).map((k) => (
          <fieldset className="my-4" key={k}>
            <legend className="font-medium">
              {k === "crafter" ? "Code Crafter" : "B2BSearch"} · USD
            </legend>
            <div className={grid}>
              {(["start", "perThousand", "mobilePerThousand", "minimum"] as const).map((x, i) => (
                <NumberField
                  key={x}
                  label={["Start", "1,000 results", "1,000 mobiles", "Minimum cap"][i] ?? x}
                  value={p[k][x]}
                  on={(n) => change({ [k]: { ...p[k], [x]: n } })}
                />
              ))}
              <Toggle
                label="Contract and rates approved"
                value={p[k].approved}
                on={(approved) => change({ [k]: { ...p[k], approved } })}
              />
            </div>
          </fieldset>
        ))}
      </details>
      <Text
        label="Phase 9 approval reference for collection, storage, deletion and permitted use"
        value={p.approval}
        on={(approval) => change({ approval })}
      />
      <div className={grid}>
        <NumberField
          label="Staging retention days"
          value={p.retentionDays}
          on={(retentionDays) => change({ retentionDays })}
        />
        <NumberField
          label="Evidence validity days"
          value={p.expiryDays}
          on={(expiryDays) => change({ expiryDays })}
        />
        {(["enabled", "pilot", "release", "outreach", "automation", "autoRelease"] as const).map(
          (k, i) => (
            <Toggle
              key={k}
              label={
                [
                  "Approved collection",
                  "Pilot limits",
                  "Allow release",
                  "Approved human outreach",
                  "Scheduled sourcing",
                  "Approved automatic release",
                ][i] ?? k
              }
              value={p[k]}
              on={(x) => change({ [k]: x })}
            />
          ),
        )}
      </div>
      <Button type="button" onClick={() => void save()}>
        Save strict sourcing settings
      </Button>
    </div>
  );
}
export function PolicyEditor({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const q = usePolicy();
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      className="my-5 max-w-3xl rounded-lg border border-border p-4"
    >
      <summary className="cursor-pointer font-semibold">Advanced sourcing controls</summary>
      {q.data ? <Editor initial={q.data} /> : q.isError ? "Unable to load settings" : "Loading…"}
    </details>
  );
}
export function StrictFields({
  c,
  set,
  line,
}: {
  c: StrictSearch;
  set: (x: StrictSearch) => void;
  line: string;
}) {
  const q = usePolicy(),
    teams = useSourcingTeams().data?.teams ?? [];
  const [industryText, setIndustryText] = useState(c.industries.join(", "));
  const industries = useQuery({
    queryKey: ["sourcing", "provider-industries", c.provider],
    queryFn: () => api<{ industries: string[] }>(path + `b2b/providers/${c.provider}/industries`),
    staleTime: 600000,
  });
  const change = (x: Partial<StrictSearch>) => set({ ...c, ...x });
  const p = q.data;
  if (!p) return <p>{q.isError ? "Unable to load policy" : "Loading…"}</p>;
  const areas = p.territories.filter(
    (x) => x.active && x.lines.includes(line) && x.teams.includes(c.team),
  );
  const card = p[c.provider];
  const result = strictSchema.safeParse(c);
  return (
    <div className="flex flex-col gap-5 text-13">
      <div className={grid}>
        <label className={field}>
          Team
          <select
            className={select}
            value={c.team}
            onChange={(e) => change({ team: e.target.value, territories: [] })}
          >
            <option value="">Choose team</option>
            {teams.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        <label className={field}>
          Provider
          <select
            className={select}
            value={c.provider}
            onChange={(e) => change({ provider: e.target.value as StrictSearch["provider"] })}
          >
            <option value="crafter">Code Crafter</option>
            <option value="b2bsearch">B2BSearch</option>
          </select>
        </label>
      </div>
      <Toggle
        label="Discover businesses on Maps before domain enrichment"
        value={c.combined}
        on={(combined) => change({ combined })}
      />
      {Array.from(new Set(areas.map((t) => t.country + " / " + t.state))).map((region) => (
        <button
          key={region}
          type="button"
          className="underline"
          onClick={() =>
            change({
              territories: areas
                .filter(
                  (t) =>
                    t.country + " / " + t.state === region &&
                    (!t.locality ||
                      !areas.some(
                        (other) =>
                          !other.locality &&
                          other.state === t.state &&
                          other.country === t.country &&
                          other.city === t.city,
                      )),
                )
                .sort((a, b) => a.priority - b.priority)
                .map((t) => t.id),
            })
          }
        >
          Select approved areas in {region}
        </button>
      ))}
      <Options
        label="Approved territories in selection order"
        values={areas.map((x) => x.id)}
        names={Object.fromEntries(
          areas.map((x) => [
            x.id,
            [x.locality, x.city, x.state, x.country].filter(Boolean).join(", "),
          ]),
        )}
        value={c.territories}
        on={(territories) => change({ territories })}
      />
      {!areas.length && (
        <p>Choose a team and line with approved territories in Lead sourcing settings.</p>
      )}
      <Languages value={c.languages} on={(languages) => change({ languages })} />
      <Options
        label="Employee presets"
        values={bands}
        value={c.ranges.map(bandLabel)}
        on={(x) => change({ ranges: x.map((v) => parseBand(v)!).filter(Boolean) })}
      />
      <label className={field}>
        Exact counts or inclusive ranges, separated by commas
        <Input
          key={c.ranges.map(bandLabel).join(",")}
          defaultValue={c.ranges.map(bandLabel).join(", ")}
          placeholder="60-80, 100, 201-500"
          onBlur={(e) => {
            const rows = split(e.target.value).map(parseBand);
            if (rows.some((x) => !x)) {
              toast.error("Invalid employee ranges");
              change({ ranges: [] });
            } else change({ ranges: rows.filter((x) => !!x) });
          }}
        />
      </label>
      <Options
        label="Current role"
        values={Object.keys(p.aliases)}
        value={c.roles}
        on={(roles) => change({ roles })}
      />
      <label className={field}>
        Industries, separated by commas
        <Input
          value={industryText}
          onChange={(event) => {
            setIndustryText(event.target.value);
            change({ industries: split(event.target.value) });
          }}
        />
      </label>
      {industries.data?.industries.length ? (
        <label className={field}>
          Add a supported provider industry
          <select
            className={select}
            value=""
            onChange={(e) => {
              if (e.target.value) {
                const selected = [
                  ...c.industries.filter((x) => industries.data.industries.includes(x)),
                  e.target.value,
                ].filter((x, i, all) => all.indexOf(x) === i);
                setIndustryText(selected.join(", "));
                change({ industries: selected });
              }
            }}
          >
            <option value="">Choose an industry</option>
            {industries.data.industries.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
          {c.industries.some((x) => !industries.data.industries.includes(x)) && (
            <span role="alert">
              This provider does not accept one or more selected industries. Choose a supported
              industry. Selecting one replaces unsupported entries.
            </span>
          )}
        </label>
      ) : industries.isError ? (
        <p role="alert">
          Unable to load provider industries. The run preview will validate your input.
        </p>
      ) : null}
      <List label="Excluded terms" value={c.exclude} on={(exclude) => change({ exclude })} />
      <Text
        label="Founded on or after (optional)"
        type="date"
        value={c.foundedAfter ?? ""}
        on={(x) => change({ foundedAfter: x || null })}
      />
      <details>
        <summary className="cursor-pointer">Discovery questions</summary>
        {[...new Set([...c.industries, "absent"])].map((x) => (
          <Text
            key={x}
            label={x === "absent" ? "Confirmed website absence" : x}
            value={c.services[x] ?? ""}
            on={(v) => {
              const services = { ...c.services };
              if (v) services[x] = v;
              else delete services[x];
              change({ services });
            }}
          />
        ))}
      </details>
      <p>
        Requires a named employee, current title, employer location and Indian personal mobile.
        Phone format alone cannot establish ownership.
      </p>
      <Toggle
        label="Require independent confirmation"
        value={c.confirmed}
        on={(confirmed) => change({ confirmed })}
      />
      <Toggle
        label="Require active business evidence"
        value={c.activeRequired}
        on={(activeRequired) => change({ activeRequired })}
      />
      <Toggle
        label="Release passing records automatically after approval"
        value={c.automaticRelease}
        on={(automaticRelease) => change({ automaticRelease })}
      />
      <div className={grid}>
        {(["limit", "daily", "monthly", "bandQuota", "monthlyUsd", "priority"] as const).map(
          (k, i) => (
            <NumberField
              key={k}
              label={
                [
                  "Maximum rows per request",
                  "Daily rows",
                  "Monthly rows",
                  "Monthly rows per band",
                  "Monthly USD",
                  "Priority",
                ][i] ?? k
              }
              value={c[k]}
              on={(x) => change({ [k]: x })}
            />
          ),
        )}
        <details>
          <summary className="cursor-pointer">Override monthly limits by employee range</summary>
          {c.ranges.map(bandLabel).map((band) => (
            <NumberField
              key={band}
              label={band + " employees"}
              value={c.bandQuotas?.[band] ?? c.bandQuota}
              on={(value) => change({ bandQuotas: { ...c.bandQuotas, [band]: value } })}
            />
          ))}
        </details>
        <label className={field}>
          Expansion
          <select
            className={select}
            value={c.expansion}
            onChange={(e) => change({ expansion: e.target.value as StrictSearch["expansion"] })}
          >
            <option value="fixed">First territory</option>
            <option value="approved">Manager-approved waves</option>
            <option value="automatic">Approved list automatically</option>
          </select>
        </label>
        {c.expansion === "approved" && (
          <NumberField label="Approved waves" value={c.wave} on={(wave) => change({ wave })} />
        )}
        <label className={field}>
          Schedule
          <select
            className={select}
            value={c.mode}
            onChange={(e) => change({ mode: e.target.value as StrictSearch["mode"] })}
          >
            {["manual", "daily", "weekly", "refill"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        {c.mode === "weekly" && (
          <NumberField
            label="Weekday (0 Sunday to 6 Saturday)"
            value={c.weekday}
            on={(weekday) => change({ weekday })}
          />
        )}
        <Text label="Search time IST" type="time" value={c.time} on={(time) => change({ time })} />
        <Text
          label="Distribution IST"
          type="time"
          value={c.distribution}
          on={(distribution) => change({ distribution })}
        />
      </div>
      <p aria-live="polite">
        {c.ranges.map(bandLabel).join(", ")} employees · {c.roles.join(", ")} · {c.mode} · up to $
        {(card.start + (c.limit * (card.perThousand + card.mobilePerThousand)) / 1000).toFixed(4)}{" "}
        in B2B events {c.combined ? "plus Maps" : ""}
      </p>
      {!result.success && (
        <p role="alert">
          Check {result.error.issues[0]?.path.join(" / ")} · {result.error.issues[0]?.message}
        </p>
      )}
      {(!p.enabled || !card.approved) && <p>Runs are blocked until legal and provider approval.</p>}
    </div>
  );
}
export function Campaign({ s }: { s: SavedSearch }) {
  const [open, set] = useState(false);
  const q = useSearch(open ? s.id : ""),
    qc = useQueryClient();
  const c = s.strict;
  if (!c) return null;
  async function control(action: string, segment?: string) {
    try {
      await api(path + "searches/" + s.id + "/control", {
        method: "POST",
        body: { action, segment },
      });
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
    } catch (e) {
      toastError(e);
    }
  }
  return (
    <div className="flex flex-col gap-2 text-13">
      <p>
        {c.combined ? "Maps + " : ""}
        {c.provider === "crafter" ? "Code Crafter" : "B2BSearch"} ·{" "}
        {c.ranges.map(bandLabel).join(", ")} employees · {c.industries.join(", ")}
      </p>
      <p>
        {c.roles.join(", ")} · {c.languages.join(", ")} ·{" "}
        {c.confirmed ? "Independent evidence" : "Reported evidence"} · {c.mode}{" "}
        {c.mode !== "manual" ? c.time + " IST" : ""}
      </p>
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="secondary"
          onClick={() => void control(s.paused ? "resume" : "pause")}
        >
          {s.paused ? "Resume" : "Pause"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => set(!open)} aria-expanded={open}>
          Coverage and runs
        </Button>
      </div>
      {open &&
        q.data?.search.segments?.map((x) => (
          <div key={x.id} className="flex flex-wrap items-center gap-2">
            {x.area} · {x.band} · {x.industry} ·{" "}
            {x.leaseRunId
              ? "Reserved until " + new Date(x.leaseUntil ?? "").toLocaleString()
              : (x.reason ??
                (x.paused
                  ? "Skipped"
                  : x.due
                    ? new Date(x.due).toLocaleDateString()
                    : "Available"))}
            <Button
              variant="ghost"
              size="sm"
              disabled={!!x.leaseRunId}
              onClick={() => void control(x.paused || x.due ? "reset" : "skip", x.id)}
            >
              {x.paused || x.due ? "Reset cooldown" : "Skip"}
            </Button>
          </div>
        ))}
      {open &&
        q.data?.search.runs?.map((r) => (
          <a
            className="text-primary underline"
            key={r.id}
            href={"/sourcing/searches/run/?id=" + r.id}
          >
            {r.area} · {r.status} · {new Date(r.createdAt).toLocaleString()}
          </a>
        ))}
    </div>
  );
}
export function Candidates({ detail }: { detail: RunDetail }) {
  const qc = useQueryClient();
  const [busy, set] = useState(false);
  async function decide(id: string, action: string, proof?: unknown) {
    set(true);
    try {
      await api(path + "candidates/" + id, { method: "POST", body: { action, proof } });
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      toast.success("Review saved");
    } catch (e) {
      toastError(e);
    } finally {
      set(false);
    }
  }
  const rows = detail.candidates ?? [];
  const confirmed = rows.filter(
    (x) => x.decision === "PASS" && x.reasons.includes("CONFIRMED"),
  ).length;
  const count = (prefix: string) =>
    rows.filter((x) => !x.reasons.some((r) => r.startsWith(prefix))).length;
  return (
    <section className="flex flex-col gap-3 text-sm">
      <h2 className="font-semibold">
        {detail.provider} · {rows.length} of {detail.requested} requested
      </h2>
      {detail.provider !== "maps" && (
        <p>
          Size matched {count("SIZE_")} · named {count("NAME_")} · role matched {count("ROLE_")} ·
          company location {count("COMPANY_GEO")} · mobile present{" "}
          {rows.filter((x) => x.mobile).length} · confirmed {confirmed} · released{" "}
          {detail.run.created}
        </p>
      )}
      {rows.map((x) => (
        <details className="rounded-lg border border-border p-3" key={x.id}>
          <summary className="cursor-pointer">
            {x.facts.company ?? "Expired"} · {x.facts.person} {x.facts.title} · {x.state} ·{" "}
            {x.decision} {x.reasons.join(", ")}
          </summary>
          <p className="my-2 break-words">
            {[
              x.facts.industry,
              x.facts.domain,
              x.facts.website,
              x.facts.city,
              x.facts.state,
              x.facts.country,
              x.facts.size && x.facts.size + " employees",
              x.mobile,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <p>
            {x.reasons.includes("MAPS_REVIEW") &&
              "Release updates the existing untouched Maps prospect. "}
            Provider report retrieved {new Date(x.createdAt).toLocaleDateString()} · expires{" "}
            {new Date(x.expiresAt).toLocaleDateString()}
          </p>
          {detail.run.status === "succeeded" &&
            detail.provider !== "maps" &&
            x.decision !== "FAIL" &&
            !["expired", "released", "rejected", "suppressed", "alternative"].includes(x.state) && (
              <>
                <form
                  className="my-3 flex flex-col gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const data = Object.fromEntries(new FormData(e.currentTarget));
                    void decide(x.id, "verify", {
                      ...data,
                      language: data.language || null,
                      founded: data.founded || null,
                      size: Number(data.size),
                      active: !!data.active,
                      absent: !!data.absent,
                      employment: true,
                      ownership: true,
                      role: true,
                    });
                  }}
                >
                  <div className={grid}>
                    <label className={field}>
                      Independent evidence reference
                      <Input required minLength={5} name="reference" />
                    </label>
                    <label className={field}>
                      Date observed
                      <Input required type="date" name="date" />
                    </label>
                    <label className={field}>
                      Total employees
                      <Input name="size" type="number" required min={1} />
                    </label>
                    {["city", "state", "country", "locality"].map((k) => (
                      <label key={k} className={field}>
                        Company {k}
                        <Input name={k} defaultValue={x.facts[k] ?? ""} />
                      </label>
                    ))}
                    <label className={field}>
                      Founded
                      <Input name="founded" type="date" />
                    </label>
                    <label className={field}>
                      Confirmed preference
                      <select className={select} name="language">
                        <option value="">Unknown</option>
                        {languages.map((l) => (
                          <option key={l} value={l}>
                            {languageLabels[l]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <CheckLabel className="hover:bg-subtle">
                      <input type="checkbox" name="active" /> Active business confirmed
                    </CheckLabel>
                    <CheckLabel className="hover:bg-subtle">
                      <input type="checkbox" name="absent" /> Website absence confirmed
                    </CheckLabel>
                  </div>
                  <CheckLabel className="hover:bg-subtle">
                    <input type="checkbox" required /> I independently confirmed employer, current
                    role, total headcount, location and mobile ownership.
                  </CheckLabel>
                  <Button disabled={busy} type="submit" variant="secondary">
                    Record confirmation
                  </Button>
                </form>
                <div className="flex gap-2">
                  <Button
                    disabled={busy || x.decision !== "PASS"}
                    onClick={() => void decide(x.id, "release")}
                  >
                    Release
                  </Button>
                  <Button
                    disabled={busy}
                    variant="secondary"
                    onClick={() => void decide(x.id, "reject")}
                  >
                    Reject
                  </Button>
                </div>
              </>
            )}
        </details>
      ))}
    </section>
  );
}
type Score = {
  versionId: string;
  provider: string;
  combined: boolean;
  city: string;
  primary: Record<string, number>;
  requested: number;
  returned: number;
  eligible: number;
  confirmed: number;
  routable: number;
  checked: number;
  named: number;
  role: number;
  geo: number;
  size: number;
  mobile: number;
  duplicates: number;
  suppressed: number;
  wrong: number;
  cost: number | null;
  perQualified: number | null;
  perUsable: number | null;
  final: boolean;
  held: number;
  remaining: number;
};
export function Comparison() {
  const [open, set] = useState(false);
  const q = useQuery({
    queryKey: ["sourcing", "comparison"],
    queryFn: () => api<Score[]>(path + "b2b/comparison"),
    enabled: open,
  });
  const usd = (x: number | null) => (x === null ? "Pending" : "$" + x.toFixed(4));
  return (
    <details
      className="mb-4 rounded-lg border border-border p-4 text-13"
      onToggle={(e) => set(e.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">Compare provider performance</summary>
      {q.isError
        ? "Report unavailable"
        : q.data?.length === 0
          ? "No strict runs yet"
          : q.data?.map((x, i) => (
              <section key={i} className="mt-3 border-t border-border pt-3">
                <h3 className="font-medium">
                  {x.provider} · {x.combined ? "Maps enrichment" : "Direct"} · {x.city} · version{" "}
                  {x.versionId.slice(-6)}
                </h3>
                <p>
                  {x.returned} of {x.requested} requested · {x.eligible} eligible companies ·{" "}
                  {x.remaining} short · {x.confirmed} confirmed · {x.routable} routable
                </p>
                <p>
                  Size matched {x.size} · named {x.named} · role {x.role} · company geography{" "}
                  {x.geo} · mobile {x.mobile} · duplicates {x.duplicates} (
                  {x.returned ? Math.round((100 * x.duplicates) / x.returned) : 0}%) · suppressed{" "}
                  {x.suppressed} · wrong identity {x.wrong}
                </p>
                <p>
                  Confirmation rate{" "}
                  {x.checked ? Math.round((x.confirmed * 100) / x.checked) + "%" : "Unavailable"}{" "}
                  across {x.checked} potential matches ·{" "}
                  {x.checked >= 30 && x.confirmed >= x.checked * 0.9
                    ? "Quality threshold met"
                    : "Manual review required"}
                </p>
                <p>
                  Charges {usd(x.cost)} {x.final ? "settled" : "provisional"} · ledger {usd(x.held)}{" "}
                  · per qualified {x.eligible ? usd(x.perQualified) : "No yield"} · per confirmed
                  routable {x.routable ? usd(x.perUsable) : "No viable yield"}
                </p>
                <p className="break-words text-text-muted">
                  {Object.entries(x.primary)
                    .map(([k, n]) => k + " " + String(n))
                    .join(" · ")}
                </p>
              </section>
            ))}
    </details>
  );
}
export function EvidenceAction({ id }: { id: string }) {
  const qc = useQueryClient();
  const [kind, set] = useState("language");
  return (
    <form
      className="mt-3 flex flex-wrap gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const language = new FormData(e.currentTarget).get("language");
        void api(path + "prospects/" + id + "/evidence", {
          method: "POST",
          body: { kind, language },
        })
          .then(() => {
            toast.success("Evidence saved");
            return qc.invalidateQueries({ queryKey: ["sourcing"] });
          })
          .catch(toastError);
      }}
    >
      <select
        aria-label="Evidence update"
        className={select}
        value={kind}
        onChange={(e) => set(e.target.value)}
      >
        <option value="language">Confirmed language</option>
        <option value="correct_business">Correct business reached</option>
        <option value="decision_maker">Decision-maker reached</option>
        <option value="wrong_person">Wrong person</option>
        <option value="wrong_number">Wrong number</option>
        <option value="left_company">Left company</option>
        <option value="size_mismatch">Wrong size</option>
      </select>
      {kind === "language" && (
        <select required className={select} name="language" aria-label="Contact language">
          <option value="">Select language</option>
          {languages.map((l) => (
            <option key={l} value={l}>
              {languageLabels[l]}
            </option>
          ))}
        </select>
      )}
      <Button size="sm" variant="secondary" type="submit">
        {kind === "language"
          ? "Save and check routing"
          : ["correct_business", "decision_maker"].includes(kind)
            ? "Record conversation"
            : "Suspend outreach"}
      </Button>
    </form>
  );
}
export function Reconcile({ detail }: { detail: RunDetail }) {
  const qc = useQueryClient();
  const me = useMe().data;
  if (
    !me ||
    !can(me.permissions, "sourcing.settings") ||
    !(detail.run.status === "uncertain" || detail.run.status === "starting")
  )
    return null;
  return (
    <form
      className={grid}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        void api(path + "runs/" + detail.run.id + "/reconcile", {
          method: "POST",
          body: { reference: data.get("ref"), chargeUsd: Number(data.get("charge")) },
        })
          .then(() => qc.invalidateQueries({ queryKey: ["sourcing"] }))
          .catch(toastError);
      }}
    >
      <label className={field}>
        Final Apify billing reference
        <Input required minLength={5} name="ref" />
      </label>
      <label className={field}>
        Verified charge USD
        <Input required min={0} step="any" type="number" name="charge" />
      </label>
      <CheckLabel className="hover:bg-subtle">
        <input type="checkbox" required /> I confirmed the final amount and that no run is pending.
      </CheckLabel>
      <Button type="submit">Settle and close without import</Button>
    </form>
  );
}
