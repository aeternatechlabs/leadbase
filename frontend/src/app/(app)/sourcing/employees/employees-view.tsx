"use client";

import {
  defaultLanguageStates,
  districtsByState,
  languageLabels,
  languages,
  states,
  websiteRuleLabels,
  websiteRules,
  type Language,
  type LineShare,
  type WebsiteRule,
} from "@leadbase/shared";
import {
  Badge,
  Button,
  CheckLabel,
  ChipToggle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Table,
  TableBody,
  TableCaption,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@leadbase/ui";
import { ArrowDown, ArrowUp, Loader2, Pencil, Plus, Trash2, UsersRound, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { InlineAlert } from "@/components/inline-alert";
import { ListError, ListSkeleton } from "@/components/list-states";
import { WeekdayPicker, weekdayList } from "@/components/weekday-picker";
import { useApiMutation } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import {
  sourcingApi,
  sourcingKeys,
  useBusinessLines,
  useSourcingAgents,
  useSourcingSettings,
  type BusinessLine,
  type SourcingAgent,
} from "@/lib/sourcing-api";

// Lead sourcing → Employees (OUTREACH-BLUEPRINT §3.4): each employee's lines and shares,
// targeting, allowance, holding capacity, shift, working days, leave and automatic on or off.
// Changes apply from the next planning run; owned prospects and scheduled work never change.

type StateCode = keyof typeof states;
const stateCodes = Object.keys(states) as StateCode[];

/** Equal shares that total 100, the extra points to the first lines. */
function evenShares(n: number) {
  return Array.from({ length: n }, (_, i) => Math.floor(100 / n) + (i < 100 % n ? 1 : 0));
}

function targetingSummary(share: LineShare, line: BusinessLine | undefined) {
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
function LineTargeting({
  share,
  line,
  onChange,
}: {
  share: LineShare;
  line: BusinessLine | undefined;
  onChange: (next: LineShare) => void;
}) {
  const id = `tg-${share.lineId}`;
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

function ProfileDialog({
  agent,
  lines,
  languageStates,
  onClose,
}: {
  agent: SourcingAgent;
  lines: BusinessLine[];
  languageStates: Record<string, string[]>;
  onClose: () => void;
}) {
  const team = agent.team;
  const [langs, setLangs] = useState<Language[]>(agent.workingLanguages);
  const [shares, setShares] = useState<LineShare[]>(agent.profile.shares);
  const [allowance, setAllowance] = useState(
    agent.dailyLimitOverride === null ? "" : String(agent.dailyLimitOverride),
  );
  const [holding, setHolding] = useState(
    agent.holdingCapacityOverride === null ? "" : String(agent.holdingCapacityOverride),
  );
  const [ownShift, setOwnShift] = useState(agent.shiftStart !== null || agent.shiftEnd !== null);
  const [shiftStart, setShiftStart] = useState(agent.shiftStart ?? agent.profile.shiftStart);
  const [shiftEnd, setShiftEnd] = useState(agent.shiftEnd ?? agent.profile.shiftEnd);
  const [ownDays, setOwnDays] = useState(agent.workingDays.length > 0);
  const [days, setDays] = useState(agent.profile.workingDays);
  const [leave, setLeave] = useState(agent.leaveDays);
  const [newLeave, setNewLeave] = useState("");
  const [automatic, setAutomatic] = useState(agent.profile.automatic);
  const [error, setError] = useState<string>();
  const [suggested, setSuggested] = useState<string>();
  const save = useApiMutation(sourcingApi.updateProfile, {
    invalidate: [sourcingKeys.agents],
    success: `${agent.name}'s profile saved`,
    fieldErrors: true,
  });
  const total = shares.reduce((sum, s) => sum + s.share, 0);
  const lineOf = (id: string) => lines.find((l) => l.id === id);
  const unused = lines.filter((l) => l.active && !shares.some((s) => s.lineId === l.id));

  function toggleLanguage(lang: Language) {
    if (langs.includes(lang)) {
      setLangs(langs.filter((l) => l !== lang));
      return;
    }
    setLangs([...langs, lang]);
    // Picking a language fills in its suggested states (§3.4). It is never a matching filter.
    const codes = (languageStates[lang] ?? defaultLanguageStates[lang] ?? []).filter(
      (c): c is StateCode => c in states,
    );
    if (!codes.length || !shares.length) return;
    setShares(
      shares.map((s) => ({
        ...s,
        states: [
          ...s.states,
          ...codes
            .filter((code) => !s.states.some((x) => x.code === code))
            .map((code) => ({ code, districts: [] })),
        ],
      })),
    );
    setSuggested(
      `Suggested states added for ${languageLabels[lang]}: ${codes.map((c) => states[c]).join(", ")}.`,
    );
  }

  function move(i: number, by: -1 | 1) {
    const next = [...shares];
    const [item] = next.splice(i, 1);
    if (!item) return;
    next.splice(i + by, 0, item);
    setShares(next);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!shares.length) return setError("Choose at least one business line.");
    if (total !== 100) return setError(`The shares total ${String(total)}%. Make them total 100%.`);
    if (ownDays && !days.length) return setError("Choose at least one working day.");
    if (ownShift && shiftStart >= shiftEnd) return setError("The shift must end after it starts.");
    setError(undefined);
    try {
      await save.mutateAsync({
        id: agent.id,
        workingLanguages: langs,
        lineShares: shares,
        dailyLimitOverride: allowance === "" ? null : Math.max(0, Math.floor(Number(allowance))),
        holdingCapacityOverride: holding === "" ? null : Math.max(0, Math.floor(Number(holding))),
        shiftStart: ownShift ? shiftStart : null,
        shiftEnd: ownShift ? shiftEnd : null,
        workingDays: ownDays ? days : [],
        leaveDays: leave,
        automatic,
      });
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? (Object.values(err.details ?? {})[0]?.[0] ?? err.message)
          : "Could not save.",
      );
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>{agent.name}</DialogTitle>
          <DialogDescription>
            {team ? `${team.name}. ` : "No team, so the standard defaults apply. "}
            Changes apply from the next planning run. Prospects they hold stay with them.
          </DialogDescription>
        </DialogHeader>
        <form
          id="profile-form"
          onSubmit={(e) => void onSubmit(e)}
          noValidate
          className="grid gap-5"
        >
          {error ? <InlineAlert>{error}</InlineAlert> : null}
          <CheckLabel>
            <Switch
              checked={automatic}
              onCheckedChange={(v) => setAutomatic(v === true)}
              aria-describedby="pf-auto-hint"
            />
            Automatic sourcing and assignment
          </CheckLabel>
          <p id="pf-auto-hint" className="-mt-4 text-13 text-text-muted">
            Off means they receive no prospects from distribution or Get more.
          </p>

          <div className="grid gap-2">
            <p className="text-sm font-medium text-text">Languages</p>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Languages">
              {languages.map((l) => (
                <ChipToggle key={l} on={langs.includes(l)} onClick={() => toggleLanguage(l)}>
                  {languageLabels[l]}
                </ChipToggle>
              ))}
            </div>
            {suggested ? (
              <p role="status" className="text-13 text-text-muted">
                {suggested}
              </p>
            ) : null}
          </div>

          <fieldset className="grid gap-3">
            <legend className="mb-1 text-sm font-medium text-text">
              Business lines and shares
            </legend>
            <p className="-mt-2 text-13 text-text-muted">
              The order is priority. A line short of prospects passes its slots down the list.
            </p>
            {shares.map((s, i) => (
              <div key={s.lineId} className="grid gap-2 rounded-input border border-border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1 font-medium text-text">
                    {i + 1}. {lineOf(s.lineId)?.name ?? s.lineId}
                  </span>
                  <label htmlFor={`pf-share-${s.lineId}`} className="text-13 text-text-muted">
                    Share %
                  </label>
                  <Input
                    id={`pf-share-${s.lineId}`}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={100}
                    value={s.share}
                    onChange={(e) =>
                      setShares(
                        shares.map((x, j) =>
                          j === i
                            ? {
                                ...x,
                                share: Math.min(
                                  100,
                                  Math.max(0, Math.floor(Number(e.target.value) || 0)),
                                ),
                              }
                            : x,
                        ),
                      )
                    }
                    className="h-9 w-20"
                  />
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Move ${lineOf(s.lineId)?.name ?? "line"} up`}
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Move ${lineOf(s.lineId)?.name ?? "line"} down`}
                    disabled={i === shares.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${lineOf(s.lineId)?.name ?? "line"}`}
                    onClick={() => setShares(shares.filter((_, j) => j !== i))}
                    className="text-text-muted hover:bg-danger-tint hover:text-danger"
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
                <LineTargeting
                  share={s}
                  line={lineOf(s.lineId)}
                  onChange={(next) => setShares(shares.map((x, j) => (j === i ? next : x)))}
                />
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-2">
              {unused.length ? (
                <Select
                  value=""
                  onValueChange={(lineId) => {
                    const next = [
                      ...shares,
                      {
                        lineId,
                        share: 0,
                        states: [],
                        industryIds: [],
                        keywords: [],
                        website: null,
                      },
                    ];
                    const even = evenShares(next.length);
                    setShares(next.map((x, j) => ({ ...x, share: even[j] ?? 0 })));
                  }}
                >
                  <SelectTrigger className="h-9 w-56" aria-label="Add a business line">
                    <SelectValue placeholder="Add a business line" />
                  </SelectTrigger>
                  <SelectContent>
                    {unused.map((l) => (
                      <SelectItem key={l.id} value={l.id}>
                        {l.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
              {shares.length > 1 ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const even = evenShares(shares.length);
                    setShares(shares.map((x, j) => ({ ...x, share: even[j] ?? 0 })));
                  }}
                >
                  Split evenly
                </Button>
              ) : null}
              <span
                role="status"
                className={total === 100 ? "text-13 text-text-muted" : "text-13 text-danger"}
              >
                Total {total}%
              </span>
            </div>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              id="pf-allowance"
              label="Daily allowance"
              optional
              hint={`Blank uses the team's: ${String(team?.dailyAllowance ?? 100)}`}
            >
              <Input
                id="pf-allowance"
                type="number"
                inputMode="numeric"
                min={0}
                max={1000}
                value={allowance}
                placeholder={String(team?.dailyAllowance ?? 100)}
                onChange={(e) => setAllowance(e.target.value)}
                aria-describedby="pf-allowance-hint"
              />
            </Field>
            <Field
              id="pf-holding"
              label="Holding capacity"
              optional
              hint={`Untouched prospects held. Blank uses the team's: ${String(team?.holdingCapacity ?? 200)}`}
            >
              <Input
                id="pf-holding"
                type="number"
                inputMode="numeric"
                min={0}
                max={5000}
                value={holding}
                placeholder={String(team?.holdingCapacity ?? 200)}
                onChange={(e) => setHolding(e.target.value)}
                aria-describedby="pf-holding-hint"
              />
            </Field>
          </div>

          <div className="grid gap-2">
            <CheckLabel>
              <input
                type="checkbox"
                checked={ownShift}
                onChange={(e) => setOwnShift(e.target.checked)}
              />
              Own shift instead of the team&apos;s ({team?.shiftStart ?? "09:00"}–
              {team?.shiftEnd ?? "17:00"})
            </CheckLabel>
            {ownShift ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="pf-start" label="Shift starts">
                  <Input
                    id="pf-start"
                    type="time"
                    value={shiftStart}
                    onChange={(e) => setShiftStart(e.target.value)}
                  />
                </Field>
                <Field id="pf-end" label="Shift ends">
                  <Input
                    id="pf-end"
                    type="time"
                    value={shiftEnd}
                    onChange={(e) => setShiftEnd(e.target.value)}
                  />
                </Field>
              </div>
            ) : null}
          </div>

          <div className="grid gap-2">
            <CheckLabel>
              <input
                type="checkbox"
                checked={ownDays}
                onChange={(e) => setOwnDays(e.target.checked)}
              />
              Own working days instead of the team&apos;s (
              {weekdayList(team?.workingDays ?? [1, 2, 3, 4, 5, 6])})
            </CheckLabel>
            {ownDays ? (
              <WeekdayPicker label="Working days" value={days} onChange={setDays} />
            ) : null}
          </div>

          <div className="grid gap-2">
            <p className="text-sm font-medium text-text">Leave</p>
            <p className="text-13 text-text-muted">
              No prospects are planned or assigned on these days.
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <Field id="pf-leave" label="Add a leave day">
                <Input
                  id="pf-leave"
                  type="date"
                  value={newLeave}
                  onChange={(e) => setNewLeave(e.target.value)}
                  className="w-44"
                />
              </Field>
              <Button
                variant="secondary"
                size="sm"
                disabled={!newLeave || leave.includes(newLeave)}
                onClick={() => {
                  setLeave([...leave, newLeave].sort());
                  setNewLeave("");
                }}
              >
                <Plus aria-hidden />
                Add
              </Button>
            </div>
            {leave.length ? (
              <ul className="flex flex-wrap gap-1.5" aria-label="Leave days">
                {leave.map((d) => (
                  <li key={d}>
                    <Badge className="gap-1 pr-1">
                      {formatDate(d)}
                      <button
                        type="button"
                        aria-label={`Remove leave on ${formatDate(d)}`}
                        onClick={() => setLeave(leave.filter((x) => x !== d))}
                        className="inline-flex size-6 items-center justify-center rounded-full hover:bg-surface"
                      >
                        <X aria-hidden className="size-3.5" />
                      </button>
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </form>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="profile-form" disabled={save.isPending}>
            {save.isPending ? <Loader2 aria-hidden className="animate-spin" /> : null}
            Save profile
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function EmployeesView() {
  const me = useMe().data;
  const agents = useSourcingAgents();
  const lines = useBusinessLines().data?.lines ?? [];
  const languageStates = useSourcingSettings().data?.sourcing.languageStates ?? {};
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [editingId, setEditingId] = useState<string | null>(params.get("id"));
  const isAdmin = me?.user.role.name === "Admin";
  const editing = agents.data?.agents.find((a) => a.id === editingId) ?? null;
  const lineName = (id: string) => lines.find((l) => l.id === id)?.name ?? id;

  function close() {
    setEditingId(null);
    if (params.get("id")) router.replace(pathname);
  }

  const rows = agents.data?.agents ?? [];
  return (
    <>
      <PageHeader
        title="Employees"
        description="Each employee's lines, shares, targeting and capacity. Changes apply from the next planning run."
      />
      {agents.isPending ? (
        <ListSkeleton label="Loading employees" />
      ) : agents.isError ? (
        <ListError error={agents.error} onRetry={() => void agents.refetch()} />
      ) : !rows.length ? (
        <EmptyState
          icon={UsersRound}
          title="No employees yet"
          description="People whose role works prospects appear here."
        />
      ) : (
        <TableCard
          title="Employees"
          description={`${String(rows.length)} ${rows.length === 1 ? "employee" : "employees"}`}
        >
          <Table framed={false}>
            <TableCaption>Employees and their sourcing profiles</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Team</TableHead>
                <TableHead>Lines and shares</TableHead>
                <TableHead>Capacity</TableHead>
                <TableHead>Shift</TableHead>
                <TableHead>Automatic</TableHead>
                <TableHead className="w-14">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((a) => {
                const own = a.id === me?.user.id && !isAdmin;
                return (
                  <TableRow key={a.id}>
                    <TableCell>
                      <span className="block font-medium text-text">{a.name}</span>
                      <span className="block text-13 text-text-muted">{a.role}</span>
                    </TableCell>
                    <TableCell className="text-text-muted">
                      {a.team ? (
                        <>
                          {a.team.name}
                          {!a.team.active ? (
                            <Badge tone="warning" className="ml-1.5">
                              Inactive
                            </Badge>
                          ) : null}
                        </>
                      ) : (
                        "No team"
                      )}
                    </TableCell>
                    <TableCell className="text-text-muted">
                      {a.profile.shares
                        .map((s) => `${lineName(s.lineId)} ${String(s.share)}%`)
                        .join(" · ")}
                    </TableCell>
                    <TableCell className="tabular-nums text-text-muted">
                      {a.profile.allowance} a day
                      <span className="block text-13">
                        hold {a.profile.holding} · {a.untouched} untouched
                      </span>
                    </TableCell>
                    <TableCell className="text-text-muted">
                      {a.profile.shiftStart}–{a.profile.shiftEnd}
                      <span className="block text-13">{weekdayList(a.profile.workingDays)}</span>
                    </TableCell>
                    <TableCell>
                      <Badge tone={a.profile.automatic ? "success" : "neutral"}>
                        {a.profile.automatic ? "On" : "Off"}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={own ? "You cannot edit your own profile" : `Edit ${a.name}`}
                        title={own ? "Only an admin edits their own profile" : undefined}
                        disabled={own}
                        onClick={() => setEditingId(a.id)}
                      >
                        <Pencil aria-hidden />
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableCard>
      )}
      {editing ? (
        <ProfileDialog
          key={editing.id}
          agent={editing}
          lines={lines}
          languageStates={languageStates}
          onClose={close}
        />
      ) : null}
    </>
  );
}
