"use client";

import {
  Badge,
  Button,
  CheckLabel,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  Input,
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
import { teamDefaults } from "@leadbase/shared";
import { Loader2, Pencil, Plus, Trash2, UsersRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { WeekdayPicker, weekdayList } from "@/components/weekday-picker";
import { ApiError } from "@/lib/api";
import {
  adminApi,
  keys,
  useApiMutation,
  useTeams,
  useUsers,
  type Team,
  type TeamFields,
} from "@/lib/admin-api";

const blank: TeamFields = {
  name: "",
  active: true,
  officeLocation: null,
  managerIds: [],
  dailyAllowance: teamDefaults.dailyAllowance,
  holdingCapacity: teamDefaults.holdingCapacity,
  shiftStart: teamDefaults.shiftStart,
  shiftEnd: teamDefaults.shiftEnd,
  workingDays: [...teamDefaults.workingDays],
};

function fieldsOf(t: Team): TeamFields {
  return {
    name: t.name,
    active: t.active,
    officeLocation: t.officeLocation,
    managerIds: t.managers.map((m) => m.id),
    dailyAllowance: t.dailyAllowance,
    holdingCapacity: t.holdingCapacity,
    shiftStart: t.shiftStart,
    shiftEnd: t.shiftEnd,
    workingDays: t.workingDays,
  };
}

/** Create or edit one team: name, active, office, managers and member defaults (§3.2). */
function TeamDialog({ team, onClose }: { team: Team | null; onClose: () => void }) {
  const users = useUsers();
  const [form, setForm] = useState<TeamFields>(team ? fieldsOf(team) : blank);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const save = useApiMutation(
    (f: TeamFields) => (team ? adminApi.updateTeam({ ...f, id: team.id }) : adminApi.createTeam(f)),
    { invalidate: [keys.teams], success: team ? "Team saved" : "Team added", fieldErrors: true },
  );
  const people = (users.data?.users ?? []).filter((u) => u.status === "active" && !u.isBreakGlass);
  const set = <K extends keyof TeamFields>(k: K, v: TeamFields[K]) =>
    setForm((f) => ({ ...f, [k]: v }));
  const num = (v: string) => (v === "" ? 0 : Math.max(0, Math.floor(Number(v))));

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (!form.name.trim()) local.name = "Enter a team name.";
    if (!form.workingDays.length) local.workingDays = "Choose at least one working day.";
    if (form.shiftStart >= form.shiftEnd) local.shiftEnd = "The shift must end after it starts.";
    setErrors(local);
    if (Object.keys(local).length) return;
    try {
      await save.mutateAsync({
        ...form,
        name: form.name.trim(),
        officeLocation: form.officeLocation?.trim() || null,
      });
      onClose();
    } catch (err) {
      if (err instanceof ApiError && err.details)
        setErrors(Object.fromEntries(Object.entries(err.details).map(([k, v]) => [k, v?.[0]])));
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{team ? `Edit ${team.name}` : "Add a team"}</DialogTitle>
          <DialogDescription>
            Members without their own values use these defaults. Changes apply from the next
            planning run.
          </DialogDescription>
        </DialogHeader>
        <form id="team-form" onSubmit={(e) => void onSubmit(e)} noValidate className="grid gap-4">
          <Field id="team-name" label="Name" error={errors.name}>
            <Input
              id="team-name"
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
              autoComplete="off"
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? "team-name-error" : undefined}
            />
          </Field>
          <div className="grid gap-1">
            <CheckLabel>
              <Switch
                checked={form.active}
                onCheckedChange={(v) => set("active", v)}
                aria-describedby="team-active-hint"
              />
              Active
            </CheckLabel>
            <p id="team-active-hint" className="text-13 text-text-muted">
              An inactive team gets no new prospects. Its members keep what they hold.
            </p>
          </div>
          <Field
            id="team-office"
            label="Office location"
            optional
            hint="Shown only. Targeting is set on each employee."
          >
            <Input
              id="team-office"
              value={form.officeLocation ?? ""}
              onChange={(e) => set("officeLocation", e.target.value)}
              autoComplete="off"
              aria-describedby="team-office-hint"
            />
          </Field>
          <fieldset className="grid gap-1">
            <legend className="mb-1 text-sm font-medium text-text">Managers</legend>
            {users.isPending ? (
              <p className="text-13 text-text-muted">Loading people…</p>
            ) : (
              <div className="grid max-h-44 gap-0.5 overflow-y-auto rounded-input border border-border px-3 py-1 sm:grid-cols-2">
                {people.map((u) => (
                  <CheckLabel key={u.id}>
                    <input
                      type="checkbox"
                      checked={form.managerIds.includes(u.id)}
                      onChange={(e) =>
                        set(
                          "managerIds",
                          e.target.checked
                            ? [...form.managerIds, u.id]
                            : form.managerIds.filter((x) => x !== u.id),
                        )
                      }
                    />
                    {u.name}
                  </CheckLabel>
                ))}
              </div>
            )}
            <p className="text-13 text-text-muted">
              Managers see and act on this team, and get its members&apos; change requests.
            </p>
          </fieldset>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id="team-allowance" label="Daily allowance" hint="New prospects a day, 0–1,000">
              <Input
                id="team-allowance"
                type="number"
                inputMode="numeric"
                min={0}
                max={1000}
                value={form.dailyAllowance}
                onChange={(e) => set("dailyAllowance", num(e.target.value))}
                aria-describedby="team-allowance-hint"
              />
            </Field>
            <Field
              id="team-holding"
              label="Holding capacity"
              hint="Untouched prospects held, 0–5,000"
            >
              <Input
                id="team-holding"
                type="number"
                inputMode="numeric"
                min={0}
                max={5000}
                value={form.holdingCapacity}
                onChange={(e) => set("holdingCapacity", num(e.target.value))}
                aria-describedby="team-holding-hint"
              />
            </Field>
            <Field id="team-shift-start" label="Shift starts">
              <Input
                id="team-shift-start"
                type="time"
                value={form.shiftStart}
                onChange={(e) => set("shiftStart", e.target.value)}
              />
            </Field>
            <Field id="team-shift-end" label="Shift ends" error={errors.shiftEnd}>
              <Input
                id="team-shift-end"
                type="time"
                value={form.shiftEnd}
                onChange={(e) => set("shiftEnd", e.target.value)}
                aria-invalid={errors.shiftEnd ? true : undefined}
                aria-describedby={errors.shiftEnd ? "team-shift-end-error" : undefined}
              />
            </Field>
          </div>
          <div className="grid gap-2">
            <p className="text-sm font-medium text-text">Working days</p>
            <WeekdayPicker
              label="Working days"
              value={form.workingDays}
              onChange={(d) => set("workingDays", d)}
            />
            {errors.workingDays ? (
              <p role="alert" className="text-13 text-danger">
                {errors.workingDays}
              </p>
            ) : null}
          </div>
        </form>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="team-form" disabled={save.isPending}>
            {save.isPending ? <Loader2 aria-hidden className="animate-spin" /> : null}
            {team ? "Save team" : "Add team"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TeamRow({ team, onEdit }: { team: Team; onEdit: () => void }) {
  const remove = useApiMutation(adminApi.deleteTeam, {
    invalidate: [keys.teams],
    success: `${team.name} deleted`,
  });
  return (
    <TableRow>
      <TableCell>
        <span className="flex items-center gap-2.5">
          <span
            aria-hidden
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-subtle text-text-muted ring-1 ring-inset ring-border"
          >
            <UsersRound className="size-3.5" />
          </span>
          <span className="min-w-0">
            <span className="block font-medium text-text">{team.name}</span>
            {team.officeLocation ? (
              <span className="block text-13 text-text-muted">{team.officeLocation}</span>
            ) : null}
          </span>
        </span>
      </TableCell>
      <TableCell>
        <Badge tone={team.active ? "success" : "neutral"}>
          {team.active ? "Active" : "Inactive"}
        </Badge>
      </TableCell>
      <TableCell className="text-text-muted">
        {team.managers.length ? team.managers.map((m) => m.name).join(", ") : "None"}
      </TableCell>
      <TableCell className="tabular-nums text-text-muted">
        {team.dailyAllowance} a day · hold {team.holdingCapacity}
        <span className="block text-13">
          {team.shiftStart}–{team.shiftEnd} · {weekdayList(team.workingDays)}
        </span>
      </TableCell>
      <TableCell>
        <Badge tone={team.memberCount ? "neutral" : "warning"}>
          {team.memberCount} {team.memberCount === 1 ? "member" : "members"}
        </Badge>
      </TableCell>
      <TableCell>
        <div className="flex justify-end gap-1">
          <Button variant="ghost" size="icon" aria-label={`Edit ${team.name}`} onClick={onEdit}>
            <Pencil aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Delete ${team.name}`}
            disabled={remove.isPending}
            onClick={() => remove.mutate(team.id)}
            className="text-text-muted hover:bg-danger-tint hover:text-danger"
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

export function TeamsView() {
  const teams = useTeams();
  const [editing, setEditing] = useState<Team | "new" | null>(null);
  const count = teams.data?.teams.length ?? 0;
  const add = (
    <Button size="sm" onClick={() => setEditing("new")}>
      <Plus aria-hidden />
      Add team
    </Button>
  );
  return (
    <>
      <PageHeader
        title="Teams"
        description="Teams, their managers and the defaults their members start with."
      />
      {teams.isPending ? (
        <ListSkeleton label="Loading teams" />
      ) : teams.isError ? (
        <ListError error={teams.error} onRetry={() => void teams.refetch()} />
      ) : count === 0 ? (
        <div className="flex max-w-2xl flex-col items-start gap-4">
          {add}
          <EmptyState
            icon={UsersRound}
            title="No teams yet"
            description="Add a team to give its members a manager and shared defaults."
          />
        </div>
      ) : (
        <TableCard
          title="Teams"
          description={`${String(count)} ${count === 1 ? "team" : "teams"}`}
          actions={add}
        >
          <Table framed={false}>
            <TableCaption>Teams</TableCaption>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Managers</TableHead>
                <TableHead>Defaults</TableHead>
                <TableHead>Members</TableHead>
                <TableHead className="w-24">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {teams.data.teams.map((t) => (
                <TeamRow key={t.id} team={t} onEdit={() => setEditing(t)} />
              ))}
            </TableBody>
          </Table>
        </TableCard>
      )}
      {editing ? (
        <TeamDialog
          key={editing === "new" ? "new" : editing.id}
          team={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}
