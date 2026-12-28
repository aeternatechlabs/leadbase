"use client";

import { worksProspects } from "@leadbase/shared";
import {
  Button,
  ChipToggle,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Field,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@leadbase/ui";
import { Loader2, UserPlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ApiError } from "@/lib/api";
import { adminApi, keys, useApiMutation, type Role, type Team } from "@/lib/admin-api";
import { useBusinessLines } from "@/lib/sourcing-api";

const NO_TEAM = "none";

export function InviteDialog({ roles, teams }: { roles: Role[]; teams: Team[] }) {
  const [open, setOpen] = useState(false);
  const [external, setExternal] = useState(false);
  const [roleId, setRoleId] = useState("");
  const [teamId, setTeamId] = useState(NO_TEAM);
  // The lines the person sells (owner decision, 4 Dec 2026); none means the default line.
  const [lineIds, setLineIds] = useState<string[]>([]);
  const lines = useBusinessLines();
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const invite = useApiMutation(adminApi.invite, {
    invalidate: [keys.invites],
    success: "Invite sent",
    fieldErrors: true,
  });

  function reset(next: boolean) {
    setOpen(next);
    if (!next) {
      setRoleId("");
      setExternal(false);
      setTeamId(NO_TEAM);
      setLineIds([]);
      setErrors({});
      invite.reset();
    }
  }

  // Business lines are asked for only when the chosen role works prospects.
  const selectedRole = roles.find((r) => r.id === roleId);
  const sellsProspects = selectedRole
    ? worksProspects(selectedRole.permissions, selectedRole.name)
    : false;

  function chooseRole(id: string) {
    setRoleId(id);
    const role = roles.find((r) => r.id === id);
    if (!external && (!role || !worksProspects(role.permissions, role.name))) setLineIds([]);
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email")).trim();
    const next: Record<string, string | undefined> = {};
    if (!email) next.email = "Enter an email address.";
    if (!roleId) next.roleId = "Choose a role.";
    if (external && teamId === NO_TEAM) next.teamId = "Choose an active team.";
    if (external && !lineIds.length) next.businessLineIds = "Choose one or more business lines.";
    setErrors(next);
    if (Object.keys(next).length) return;
    try {
      await invite.mutateAsync({
        email,
        roleId,
        external,
        teamId: teamId === NO_TEAM ? null : teamId,
        businessLineIds: external || sellsProspects ? lineIds : [],
      });
      reset(false);
    } catch (err) {
      if (err instanceof ApiError && err.details) {
        setErrors(Object.fromEntries(Object.entries(err.details).map(([k, v]) => [k, v?.[0]])));
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogTrigger asChild>
        <Button>
          <UserPlus aria-hidden />
          Invite colleague
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Invite a colleague</DialogTitle>
          <DialogDescription>
            They get an email from no-reply@aeternatechlabs.com and sign in with Microsoft. The link
            expires in 48 hours.
          </DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-5" onSubmit={(e) => void onSubmit(e)} noValidate>
          <section aria-labelledby="invite-identity" className="flex flex-col gap-3">
            <h3 id="invite-identity" className="text-sm font-semibold text-text">
              Identity
            </h3>
            <Field
              id="invite-email"
              label="Work email"
              hint="Required. They sign in with Microsoft using this address."
              error={errors.email}
            >
              <Input
                id="invite-email"
                name="email"
                type="email"
                placeholder="name@aeternatechlabs.com"
                autoComplete="off"
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={errors.email ? "invite-email-error" : "invite-email-hint"}
                aria-required
              />
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={external}
                onChange={(event) => {
                  setExternal(event.target.checked);
                  if (event.target.checked && selectedRole?.name === "Admin") setRoleId("");
                  if (event.target.checked && !teams.find((team) => team.id === teamId)?.active)
                    setTeamId(NO_TEAM);
                  setLineIds([]);
                }}
              />
              Invite as a Microsoft guest
            </label>
            {external ? (
              <p className="text-13 text-text-muted">
                Guests can use the lead pipeline, linked contacts, and lead tasks within their
                assigned access.
              </p>
            ) : null}
          </section>
          <section
            aria-labelledby="invite-access"
            className="flex flex-col gap-3 border-t border-border pt-4"
          >
            <h3 id="invite-access" className="text-sm font-semibold text-text">
              Access
            </h3>
            <Field
              id="invite-role"
              label="Role"
              hint="Required. Sets what they can see and do."
              error={errors.roleId}
            >
              <Select value={roleId} onValueChange={chooseRole}>
                <SelectTrigger
                  id="invite-role"
                  aria-invalid={errors.roleId ? true : undefined}
                  aria-describedby={errors.roleId ? "invite-role-error" : "invite-role-hint"}
                  aria-required
                >
                  <SelectValue placeholder="Choose a role" />
                </SelectTrigger>
                <SelectContent>
                  {roles
                    .filter((r) => !external || r.name !== "Admin")
                    .map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {r.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </Field>
          </section>
          <section
            aria-labelledby="invite-assign"
            className="flex flex-col gap-3 border-t border-border pt-4"
          >
            <h3 id="invite-assign" className="text-sm font-semibold text-text">
              Assignment
            </h3>
            <Field
              id="invite-team"
              label={external ? "Team" : "Team (optional)"}
              error={errors.teamId}
            >
              <Select value={teamId} onValueChange={setTeamId}>
                <SelectTrigger id="invite-team">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_TEAM}>No team</SelectItem>
                  {teams
                    .filter((t) => !external || t.active)
                    .map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </Field>
            {external || (sellsProspects && lines.data?.lines.length) ? (
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium text-text">
                  {external ? "Business lines" : "Business lines (optional)"}
                </legend>
                <p className="text-13 text-text-muted">
                  {external
                    ? "Choose the business lines this guest can work in."
                    : "Choose which lines they receive prospects from while on duty. Leaving this empty uses the default line."}
                </p>
                {errors.businessLineIds ? (
                  <p role="alert" className="text-sm text-danger">
                    {errors.businessLineIds}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-x-6 gap-y-2">
                  {lines.data?.lines
                    .filter((l) => !external || l.active)
                    .map((l) => {
                      const on = lineIds.includes(l.id);
                      return (
                        <ChipToggle
                          key={l.id}
                          on={on}
                          onClick={() =>
                            setLineIds((cur) =>
                              on ? cur.filter((x) => x !== l.id) : [...cur, l.id],
                            )
                          }
                        >
                          {l.name}
                        </ChipToggle>
                      );
                    })}
                </div>
              </fieldset>
            ) : null}
          </section>
          <DialogFooter>
            <Button variant="secondary" onClick={() => reset(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={invite.isPending}>
              {invite.isPending ? <Loader2 aria-hidden className="animate-spin" /> : null}
              Send invite
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
