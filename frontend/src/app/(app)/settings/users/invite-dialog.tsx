"use client";

import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Field,
  Input,
  Label,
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
      setTeamId(NO_TEAM);
      setLineIds([]);
      setErrors({});
      invite.reset();
    }
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email")).trim();
    const next: Record<string, string | undefined> = {};
    if (!email) next.email = "Enter an email address.";
    if (!roleId) next.roleId = "Choose a role.";
    setErrors(next);
    if (Object.keys(next).length) return;
    try {
      await invite.mutateAsync({
        email,
        roleId,
        teamId: teamId === NO_TEAM ? null : teamId,
        businessLineIds: lineIds,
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
        <form className="flex flex-col gap-4" onSubmit={(e) => void onSubmit(e)} noValidate>
          <Field id="invite-email" label="Office email" error={errors.email}>
            <Input
              id="invite-email"
              name="email"
              type="email"
              placeholder="name@aeternatechlabs.com"
              autoComplete="off"
              aria-invalid={errors.email ? true : undefined}
              aria-describedby={errors.email ? "invite-email-error" : undefined}
            />
          </Field>
          <Field id="invite-role" label="Role" error={errors.roleId}>
            <Select value={roleId} onValueChange={setRoleId}>
              <SelectTrigger
                id="invite-role"
                aria-invalid={errors.roleId ? true : undefined}
                aria-describedby={errors.roleId ? "invite-role-error" : undefined}
              >
                <SelectValue placeholder="Choose a role" />
              </SelectTrigger>
              <SelectContent>
                {roles.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field id="invite-team" label="Team (optional)" error={errors.teamId}>
            <Select value={teamId} onValueChange={setTeamId}>
              <SelectTrigger id="invite-team">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_TEAM}>No team</SelectItem>
                {teams.map((t) => (
                  <SelectItem key={t.id} value={t.id}>
                    {t.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {lines.data?.lines.length ? (
            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium text-text">
                Business lines (for lead generation roles)
              </legend>
              <p className="text-13 text-text-muted">
                What they sell. They receive prospects from these lines once they accept and go on
                duty. None chosen means the default line.
              </p>
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                {lines.data.lines.map((l) => (
                  <div key={l.id} className="flex items-center gap-2">
                    <Checkbox
                      id={`invite-line-${l.id}`}
                      checked={lineIds.includes(l.id)}
                      onCheckedChange={(v) =>
                        setLineIds((cur) =>
                          v === true ? [...cur, l.id] : cur.filter((x) => x !== l.id),
                        )
                      }
                    />
                    <Label htmlFor={`invite-line-${l.id}`}>{l.name}</Label>
                  </div>
                ))}
              </div>
            </fieldset>
          ) : null}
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
