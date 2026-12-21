"use client";

import {
  Badge,
  Button,
  EmptyState,
  Input,
  Table,
  TableBody,
  TableCaption,
  TableCard,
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
      className="flex flex-wrap items-start gap-2"
    >
      <div className="min-w-0 flex-1">
        <label htmlFor="team-name" className="sr-only">
          New team name
        </label>
        <Input
          id="team-name"
          name="name"
          placeholder="New team name"
          autoComplete="off"
          className="h-8 w-full max-w-44"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "team-name-error" : undefined}
        />
        {error ? (
          <p id="team-name-error" role="alert" className="mt-1 text-xs text-danger">
            {error}
          </p>
        ) : null}
      </div>
      <Button type="submit" size="sm" disabled={create.isPending}>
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
      <TableCell>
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
          <span className="flex items-center gap-2.5">
            <span
              aria-hidden
              className="flex size-7 items-center justify-center rounded-full bg-subtle text-text-muted ring-1 ring-inset ring-border"
            >
              <UsersRound className="size-3.5" />
            </span>
            <span className="font-medium text-text">{team.name}</span>
          </span>
        )}
      </TableCell>
      <TableCell>
        <Badge tone={team.memberCount ? "neutral" : "warning"}>
          {team.memberCount} {team.memberCount === 1 ? "member" : "members"}
        </Badge>
      </TableCell>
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
  const count = teams.data?.teams.length ?? 0;
  return (
    <>
      <PageHeader
        title="Teams"
        description="Group people so managers can see their team's records."
      />
      {teams.isPending ? (
        <ListSkeleton label="Loading teams" />
      ) : teams.isError ? (
        <ListError error={teams.error} onRetry={() => void teams.refetch()} />
      ) : count === 0 ? (
        <div className="flex max-w-2xl flex-col gap-4">
          <AddTeam />
          <EmptyState
            icon={UsersRound}
            title="No teams yet"
            description="Teams are optional. Add one when you need team-scoped access."
          />
        </div>
      ) : (
        <TableCard
          title="Teams"
          description={`${String(count)} ${count === 1 ? "team" : "teams"}`}
          actions={<AddTeam />}
        >
          <Table framed={false}>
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
        </TableCard>
      )}
    </>
  );
}
