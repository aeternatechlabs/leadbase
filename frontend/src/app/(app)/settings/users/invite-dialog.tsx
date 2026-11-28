"use client";

import {
  Button,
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

const NO_TEAM = "none";

export function InviteDialog({ roles, teams }: { roles: Role[]; teams: Team[] }) {
  const [open, setOpen] = useState(false);
  const [roleId, setRoleId] = useState("");
  const [teamId, setTeamId] = useState(NO_TEAM);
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
      await invite.mutateAsync({ email, roleId, teamId: teamId === NO_TEAM ? null : teamId });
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
            They get an email from no-reply@aeternatechlabs.com and sign in with Microsoft. The link expires in 48
            hours.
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
