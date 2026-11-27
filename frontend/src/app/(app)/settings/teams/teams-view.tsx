"use client";

import {
  Button,
  EmptyState,
  Field,
  Input,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@leadbase/ui";
import { Check, Loader2, Pencil, Plus, Trash2, UsersRound, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { ApiError } from "@/lib/api";
import { adminApi, keys, useApiMutation, useTeams, type Team } from "@/lib/admin-api";

function AddTeam() {
  const [error, setError] = useState<string | undefined>();
  const create = useApiMutation(adminApi.createTeam, {
    invalidate: [keys.teams],
    success: "Team added",
    fieldErrors: true,
  });

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const name = String(new FormData(form).get("name")).trim();
    if (name.length < 2) {
      setError("Use at least 2 characters.");
      return;
    }
    try {
      await create.mutateAsync(name);
      form.reset();
      setError(undefined);
    } catch (err) {
      if (err instanceof ApiError) setError(err.details?.name?.[0] ?? err.message);
    }
  }

  return (
    <form
      onSubmit={(e) => void onSubmit(e)}
      noValidate
      className="mb-6 flex max-w-lg items-start gap-2"
    >
      <div className="flex-1">
        <Field id="team-name" label="New team" error={error}>
          <Input
            id="team-name"
            name="name"
            placeholder="For example, Inside sales"
            autoComplete="off"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "team-name-error" : undefined}
          />
        </Field>
      </div>
      <Button type="submit" className="mt-[26px]" disabled={create.isPending}>
        {create.isPending ? <Loader2 aria-hidden className="animate-spin" /> : <Plus aria-hidden />}
        Add team
      </Button>
    </form>
  );
}

function TeamRow({ team }: { team: Team }) {
  const [editing, setEditing] = useState(false);
  const rename = useApiMutation(adminApi.renameTeam, {
    invalidate: [keys.teams],
    success: "Team renamed",
  });
  const remove = useApiMutation(adminApi.deleteTeam, {
    invalidate: [keys.teams],
    success: `${team.name} deleted`,
  });

  async function onRename(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name")).trim();
    if (name && name !== team.name)
      await rename.mutateAsync({ id: team.id, name }).catch(() => undefined);
    setEditing(false);
  }

  return (
    <TableRow>
      <TableCell className="font-medium">
        {editing ? (
          <form onSubmit={(e) => void onRename(e)} className="flex items-center gap-2">
            <Input
              name="name"
              defaultValue={team.name}
              aria-label={`New name for ${team.name}`}
              className="h-8 max-w-xs"
              autoFocus
            />
            <Button type="submit" variant="ghost" size="icon" aria-label="Save name">
              <Check aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Cancel rename"
              onClick={() => setEditing(false)}
            >
              <X aria-hidden />
            </Button>
          </form>
        ) : (
          team.name
        )}
      </TableCell>
      <TableCell className="tabular-nums text-text-muted">{team.memberCount}</TableCell>
      <TableCell>
        <div className="flex justify-end gap-1">
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Rename ${team.name}`}
            onClick={() => setEditing(true)}
          >
            <Pencil aria-hidden />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Delete ${team.name}`}
            disabled={remove.isPending}
            onClick={() => remove.mutate(team.id)}
            className="text-danger hover:bg-danger-tint"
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
  return (
    <>
      <PageHeader
        title="Teams"
        description="Group people so managers can see their team's records."
      />
      <AddTeam />
      {teams.isPending ? (
        <ListSkeleton label="Loading teams" />
      ) : teams.isError ? (
        <ListError error={teams.error} onRetry={() => void teams.refetch()} />
      ) : teams.data.teams.length === 0 ? (
        <EmptyState
          icon={UsersRound}
          title="No teams yet"
          description="Teams are optional. Add one when you need team-scoped access."
        />
      ) : (
        <Table>
          <TableCaption>Teams</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Members</TableHead>
              <TableHead className="w-28">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {teams.data.teams.map((t) => (
              <TeamRow key={t.id} team={t} />
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
}
