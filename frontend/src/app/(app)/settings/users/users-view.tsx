"use client";

import { worksProspects } from "@leadbase/shared";
import {
  Avatar,
  Badge,
  Button,
  ChipToggle,
  Collapse,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  Field,
  Input,
  controlClass,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCaption,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@leadbase/ui";
import {
  CircleCheck,
  ContactRound,
  MailPlus,
  CircleOff,
  Clock,
  MailX,
  MoreHorizontal,
  ShieldAlert,
  SlidersHorizontal,
  UserPlus,
} from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import {
  adminApi,
  formatDateTime,
  keys,
  useApiMutation,
  useInvites,
  useRoles,
  useTeams,
  useUsers,
  type Invite,
  type Role,
  type Team,
  type User,
} from "@/lib/admin-api";
import { FreshSessionNotice } from "@/components/fresh-session";
import { useFreshSession, useMe } from "@/lib/auth";
import { useMediaQuery } from "@/lib/use-media";
import { useBusinessLines, useHandOverPreview } from "@/lib/sourcing-api";
import { InviteDialog } from "./invite-dialog";

function StatusBadge({ user }: { user: User }) {
  return user.status === "active" ? (
    <Badge tone="success">
      <CircleCheck aria-hidden />
      Active
    </Badge>
  ) : (
    <Badge tone="neutral">
      <CircleOff aria-hidden />
      Deactivated
    </Badge>
  );
}

const roleWorks = (r: Role | undefined) => (r ? worksProspects(r.permissions, r.name) : false);

/** Who can take someone's follow-ups: other active people whose role works prospects. */
const takersFor = (user: User, users: User[], roles: Role[]) =>
  users.filter(
    (u) =>
      u.status === "active" &&
      !u.isGuest &&
      u.id !== user.id &&
      roleWorks(roles.find((r) => r.id === u.role.id)),
  );

function RoleCell({
  user,
  users,
  roles,
  isSelf,
}: {
  user: User;
  users: User[];
  roles: Role[];
  isSelf: boolean;
}) {
  const update = useApiMutation(adminApi.updateUser, {
    invalidate: [keys.users, keys.roles],
    success: "Role updated",
  });
  // A role without prospects hands the person's follow-ups over (owner decision, 4 Dec 2026),
  // so the admin picks who takes them first.
  const [pendingRole, setPendingRole] = useState<string | null>(null);
  const [to, setTo] = useState(TEAM_LEAD_DEFAULT);
  // Role changes need a recent sign-in (MASTER-PLAN §8.1).
  const fresh = useFreshSession();
  if (user.isBreakGlass) {
    return (
      <Badge tone="warning">
        <ShieldAlert aria-hidden />
        Break-glass admin
      </Badge>
    );
  }
  const current = roles.find((r) => r.id === user.role.id);
  const takers = takersFor(user, users, roles);
  return (
    <>
      <Select
        value={user.role.id}
        disabled={!fresh || update.isPending || user.status !== "active"}
        onValueChange={(roleId) => {
          const next = roles.find((r) => r.id === roleId);
          if (!user.isGuest && roleWorks(current) && !roleWorks(next)) {
            setTo(TEAM_LEAD_DEFAULT);
            setPendingRole(roleId);
          } else update.mutate({ id: user.id, roleId });
        }}
      >
        <SelectTrigger
          className="h-8 w-36"
          aria-label={`Role for ${user.name}${isSelf ? " (you)" : ""}`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {roles
            .filter((r) => !user.isGuest || r.name !== "Admin")
            .map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.name}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
      {pendingRole ? (
        <Dialog open onOpenChange={(v) => !v && setPendingRole(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                Make {user.name} {roles.find((r) => r.id === pendingRole)?.name}?
              </DialogTitle>
              <DialogDescription>
                This role does not work prospects. Their untouched prospects go back to the pool;
                their follow-ups go to the person you choose if they have the line, else to a team
                lead who has it, else to the pool.
              </DialogDescription>
            </DialogHeader>
            <Field id={`role-handover-${user.id}`} label="Follow-ups go to">
              <Select value={to} onValueChange={setTo}>
                <SelectTrigger id={`role-handover-${user.id}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={TEAM_LEAD_DEFAULT}>
                    Their team lead (the pool if there is none)
                  </SelectItem>
                  {takers.map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.name} ({u.role.name})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <HandOverCounts userId={user.id} to={to} />
            <DialogFooter>
              <Button variant="secondary" onClick={() => setPendingRole(null)}>
                Cancel
              </Button>
              <Button
                disabled={update.isPending}
                onClick={() =>
                  update.mutate(
                    {
                      id: user.id,
                      roleId: pendingRole,
                      handOverTo: to === TEAM_LEAD_DEFAULT ? null : to,
                    },
                    { onSuccess: () => setPendingRole(null) },
                  )
                }
              >
                Change role
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  );
}

/** A Select value cannot be empty, so "No team" uses this. */
const NO_TEAM = "none";

/**
 * Moves a user to another team or out of their team (§13). Team leads manage only their own
 * team's agents, and a team can be deleted only once it has no members.
 */
function TeamCell({ user, teams }: { user: User; teams: Team[] }) {
  const update = useApiMutation(adminApi.updateUser, {
    invalidate: [keys.users, keys.teams],
    success: "Team updated",
  });
  return (
    <Select
      value={user.team?.id ?? NO_TEAM}
      disabled={update.isPending || user.status !== "active"}
      onValueChange={(v) => update.mutate({ id: user.id, teamId: v === NO_TEAM ? null : v })}
    >
      <SelectTrigger className="h-8 w-36" aria-label={`Team for ${user.name}`}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {!user.isGuest ? <SelectItem value={NO_TEAM}>No team</SelectItem> : null}
        {teams
          .filter((t) => !user.isGuest || t.active)
          .map((t) => (
            <SelectItem key={t.id} value={t.id}>
              {t.name}
            </SelectItem>
          ))}
      </SelectContent>
    </Select>
  );
}

const TEAM_LEAD_DEFAULT = "default";

/**
 * Deactivating someone (owner decision, 4 Dec 2026): their untouched prospects and retries go
 * back to the pool; their follow-ups, with the agreed callback times, go to the person chosen
 * here, else their team lead, else the pool. Warm prospects are never lost.
 */
/**
 * What the hand-over will do (owner decision, 5 Dec 2026): each follow-up goes to the person
 * chosen if they have its line, else a team lead in the same team who has it, else the pool.
 */
function HandOverCounts({ userId, to }: { userId: string; to: string }) {
  const preview = useHandOverPreview(userId, to === TEAM_LEAD_DEFAULT ? null : to);
  const c = preview.data;
  if (!c) return null;
  const items = [
    c.toChosen ? `${String(c.toChosen)} follow-ups to the person chosen` : "",
    c.toTeamLead ? `${String(c.toTeamLead)} follow-ups to a team lead with their line` : "",
    c.pool ? `${String(c.pool)} to the pool` : "",
    c.inCall ? `${String(c.inCall)} in a call now, left until the call ends` : "",
  ].filter(Boolean);
  return (
    <div role="status" className="text-13 text-text-muted">
      {items.length ? (
        <ul className="list-disc pl-5">
          {items.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      ) : (
        "They hold no prospects."
      )}
    </div>
  );
}

function DeactivateDialog({
  user,
  users,
  roles,
  open,
  onOpenChange,
}: {
  user: User;
  users: User[];
  roles: Role[];
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const [to, setTo] = useState(TEAM_LEAD_DEFAULT);
  const deactivate = useApiMutation(adminApi.deactivate, {
    invalidate: [keys.users],
    success: `${user.name} deactivated and signed out`,
  });
  const takers = takersFor(user, users, roles);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Deactivate {user.name}?</DialogTitle>
          <DialogDescription>
            They are signed out at once. Their untouched prospects go back to the pool. Their
            follow-ups go to the person you choose if they have the line, else to a team lead who
            has it, else to the pool. Someone on a live call can be deactivated once it ends.
          </DialogDescription>
        </DialogHeader>
        <Field id="handover" label="Follow-ups go to">
          <Select value={to} onValueChange={setTo}>
            <SelectTrigger id="handover">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={TEAM_LEAD_DEFAULT}>
                Their team lead (the pool if there is none)
              </SelectItem>
              {takers.map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.name} ({u.role.name})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <HandOverCounts userId={user.id} to={to} />
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={deactivate.isPending}
            onClick={() =>
              deactivate.mutate(
                { id: user.id, handOverTo: to === TEAM_LEAD_DEFAULT ? null : to },
                { onSuccess: () => onOpenChange(false) },
              )
            }
          >
            Deactivate and sign out
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function GuestBusinessLinesDialog({ user, onClose }: { user: User; onClose: () => void }) {
  const [ids, setIds] = useState(user.businessLineIds);
  const lines = useBusinessLines();
  const update = useApiMutation(adminApi.updateUser, {
    invalidate: [keys.users],
    success: "Business lines updated",
  });
  const fresh = useFreshSession();
  const active = lines.data?.lines.filter((line) => line.active) ?? [];
  const selected = ids.filter((id) => active.some((line) => line.id === id));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Business lines for {user.name}</DialogTitle>
          <DialogDescription>Choose the business lines this guest can work in.</DialogDescription>
        </DialogHeader>
        {fresh ? null : <FreshSessionNotice />}
        {lines.isError ? <p role="alert">Business lines could not be loaded.</p> : null}
        {lines.isPending ? <p role="status">Loading business lines?</p> : null}
        <div className="flex flex-wrap gap-2">
          {active.map((line) => (
            <ChipToggle
              key={line.id}
              on={ids.includes(line.id)}
              onClick={() =>
                setIds((current) =>
                  current.includes(line.id)
                    ? current.filter((id) => id !== line.id)
                    : [...current, line.id],
                )
              }
            >
              {line.name}
            </ChipToggle>
          ))}
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!fresh || !selected.length || update.isPending}
            onClick={() =>
              update.mutate({ id: user.id, businessLineIds: selected }, { onSuccess: onClose })
            }
          >
            Save business lines
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UserActions({
  user,
  users,
  roles,
  isSelf,
}: {
  user: User;
  users: User[];
  roles: Role[];
  isSelf: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  const [linesOpen, setLinesOpen] = useState(false);
  const reactivate = useApiMutation(adminApi.reactivate, {
    invalidate: [keys.users],
    success: `${user.name} reactivated`,
  });
  if (isSelf) return <span className="text-13 text-text-muted">You</span>;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={`Actions for ${user.name}`}>
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {user.isGuest ? (
            <DropdownMenuItem onSelect={() => setLinesOpen(true)}>
              Edit business lines
            </DropdownMenuItem>
          ) : null}
          {user.status === "active" ? (
            <DropdownMenuItem
              onSelect={() => setConfirm(true)}
              className="text-danger [&_svg]:text-danger"
            >
              <CircleOff aria-hidden />
              Deactivate and sign out
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => reactivate.mutate(user.id)}>
              <CircleCheck aria-hidden />
              Reactivate
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {linesOpen ? (
        <GuestBusinessLinesDialog user={user} onClose={() => setLinesOpen(false)} />
      ) : null}
      {confirm ? (
        <DeactivateDialog
          user={user}
          users={users}
          roles={roles}
          open={confirm}
          onOpenChange={setConfirm}
        />
      ) : null}
    </>
  );
}

function UsersTable({ users, roles, teams }: { users: User[]; roles: Role[]; teams: Team[] }) {
  const me = useMe().data;
  const wideList = useMediaQuery("(min-width: 640px)");
  const [q, setQ] = useState("");
  const [roleId, setRoleId] = useState("all");
  const [teamId, setTeamId] = useState("all");
  const [status, setStatus] = useState("all");
  const term = q.trim().toLowerCase();
  const filtered = users.filter((u) => {
    if (term && !u.name.toLowerCase().includes(term) && !u.email.toLowerCase().includes(term))
      return false;
    if (roleId !== "all" && u.role.id !== roleId) return false;
    if (teamId === "none" ? u.team !== null : teamId !== "all" && u.team?.id !== teamId)
      return false;
    if (status !== "all" && u.status !== status) return false;
    return true;
  });
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activeFilters = [roleId, teamId, status].filter((v) => v !== "all").length;
  const isFiltered = term !== "" || activeFilters > 0;
  return (
    <>
      <div
        role="search"
        aria-label="Filter people"
        className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2 sm:mb-4 sm:grid-cols-2 sm:gap-3 sm:rounded-card sm:border sm:border-border sm:bg-surface sm:p-4 xl:grid-cols-4"
      >
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="usr-q" className="text-13 font-medium text-text max-sm:sr-only">
            Search
          </label>
          <Input
            id="usr-q"
            type="search"
            placeholder="Name or email…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {!wideList ? (
          <Button
            variant="filter"
            size="sm"
            aria-expanded={filtersOpen}
            aria-controls="user-filters"
            onClick={() => setFiltersOpen(!filtersOpen)}
            data-active={activeFilters > 0}
          >
            <SlidersHorizontal aria-hidden /> Filters{activeFilters ? ` (${activeFilters})` : ""}
          </Button>
        ) : null}
        <Collapse
          id="user-filters"
          className="col-span-2 sm:contents sm:[&>div]:contents"
          open={wideList || filtersOpen}
        >
          <div className="space-y-2 px-1 py-1 sm:contents">
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="usr-role" className="text-13 font-medium text-text">
                Role
              </label>
              <select
                id="usr-role"
                value={roleId}
                onChange={(e) => setRoleId(e.target.value)}
                className={controlClass}
              >
                <option value="all">All roles</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="usr-team" className="text-13 font-medium text-text">
                Team
              </label>
              <select
                id="usr-team"
                value={teamId}
                onChange={(e) => setTeamId(e.target.value)}
                className={controlClass}
              >
                <option value="all">All teams</option>
                {teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
                <option value="none">No team</option>
              </select>
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="usr-status" className="text-13 font-medium text-text">
                Status
              </label>
              <select
                id="usr-status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className={controlClass}
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="deactivated">Deactivated</option>
              </select>
            </div>
          </div>
        </Collapse>
        <div className="col-span-2 flex flex-wrap items-center justify-between gap-2 xl:col-span-4">
          <p role="status" className="text-13 text-text-muted">
            Showing {filtered.length} of {users.length} {users.length === 1 ? "person" : "people"}
          </p>
          {isFiltered ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setQ("");
                setRoleId("all");
                setTeamId("all");
                setStatus("all");
              }}
            >
              Clear filters
            </Button>
          ) : null}
        </div>
      </div>
      {filtered.length === 0 ? (
        <EmptyState
          icon={UserPlus}
          title="No people match these filters"
          description="Try another search or clear the filters."
        />
      ) : (
        <TableCard title="People">
          {wideList ? (
            <Table framed={false}>
              <TableCaption>Leadbase users</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Team</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden 2xl:table-cell">Last sign-in</TableHead>
                  <TableHead className="w-16">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((u) => {
                  const isSelf = u.id === me?.user.id;
                  return (
                    <TableRow key={u.id}>
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <Avatar name={u.name} />
                          <div className="min-w-0">
                            <div className="font-medium">{u.name}</div>
                            <div className="text-13 text-text-muted">{u.email}</div>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <RoleCell user={u} users={users} roles={roles} isSelf={isSelf} />
                      </TableCell>
                      <TableCell>
                        <TeamCell user={u} teams={teams} />
                      </TableCell>
                      <TableCell>
                        <StatusBadge user={u} />
                      </TableCell>
                      <TableCell className="hidden text-13 text-text-muted 2xl:table-cell">
                        {formatDateTime(u.lastSignInAt)}
                      </TableCell>
                      <TableCell>
                        <UserActions user={u} users={users} roles={roles} isSelf={isSelf} />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          ) : (
            <ul aria-label="People" className="divide-y divide-border">
              {filtered.map((u) => {
                const isSelf = u.id === me?.user.id;
                return (
                  <li key={u.id} className="px-4 py-3">
                    <div className="flex items-start gap-3">
                      <Avatar name={u.name} />
                      <div className="min-w-0 flex-1">
                        <div className="break-words font-medium text-text">{u.name}</div>
                        <div className="break-all text-13 text-text-muted">{u.email}</div>
                        <div className="mt-1">
                          <StatusBadge user={u} />
                        </div>
                      </div>
                      <UserActions user={u} users={users} roles={roles} isSelf={isSelf} />
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <RoleCell user={u} users={users} roles={roles} isSelf={isSelf} />
                      <TeamCell user={u} teams={teams} />
                    </div>
                    {u.lastSignInAt ? (
                      <p className="mt-2 text-13 text-text-muted">
                        Last sign-in {formatDateTime(u.lastSignInAt)}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </TableCard>
      )}
    </>
  );
}

const inviteTone = {
  pending: "info",
  accepted: "success",
  revoked: "neutral",
  expired: "warning",
} as const;
const inviteLabel = {
  pending: "Pending",
  accepted: "Accepted",
  revoked: "Revoked",
  expired: "Expired",
} as const;

function InvitesTable({ invites }: { invites: Invite[] }) {
  const revoke = useApiMutation(adminApi.revokeInvite, {
    invalidate: [keys.invites],
    success: "Invite revoked",
  });
  if (!invites.length) {
    return (
      <EmptyState
        icon={UserPlus}
        title="No invites yet"
        description="Invite a colleague with their office email. They sign in with Microsoft."
      />
    );
  }
  return (
    <TableCard title="Invites" description="People who were invited but have not signed in yet.">
      <Table framed={false}>
        <TableCaption>Invites</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Email</TableHead>
            <TableHead>Role</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Invited by</TableHead>
            <TableHead>Expires</TableHead>
            <TableHead className="w-28">
              <span className="sr-only">Actions</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {invites.map((i) => (
            <TableRow key={i.id}>
              <TableCell className="font-medium">{i.email}</TableCell>
              <TableCell>{i.role.name}</TableCell>
              <TableCell>
                <Badge tone={inviteTone[i.status]}>
                  {i.status === "pending" ? <Clock aria-hidden /> : null}
                  {inviteLabel[i.status]}
                </Badge>
              </TableCell>
              <TableCell className="text-text-muted">{i.invitedBy.name}</TableCell>
              <TableCell className="text-13 text-text-muted">
                {formatDateTime(i.expiresAt)}
              </TableCell>
              <TableCell>
                {i.status === "pending" ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={revoke.isPending}
                    onClick={() => revoke.mutate(i.id)}
                    aria-label={`Revoke invite for ${i.email}`}
                  >
                    <MailX aria-hidden />
                    Revoke
                  </Button>
                ) : null}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableCard>
  );
}

export function UsersView() {
  const users = useUsers();
  const invites = useInvites();
  const roles = useRoles();
  const teams = useTeams();
  const pending = invites.data?.invites.filter((i) => i.status === "pending").length ?? 0;

  return (
    <>
      <PageHeader
        title="Users"
        description={
          <span className="max-sm:sr-only">
            Invite colleagues, set their role and team, and remove access.
          </span>
        }
        actions={
          roles.data && teams.data ? (
            <InviteDialog roles={roles.data.roles} teams={teams.data.teams} />
          ) : null
        }
      />
      <FreshSessionNotice />
      <Tabs defaultValue="users">
        <TabsList>
          <TabsTrigger value="users">
            <ContactRound aria-hidden className="size-4" />
            People
          </TabsTrigger>
          <TabsTrigger value="invites">
            <MailPlus aria-hidden className="size-4" />
            Invites{pending ? ` (${pending} pending)` : ""}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="users">
          {users.isPending || roles.isPending || teams.isPending ? (
            <ListSkeleton label="Loading users" />
          ) : users.isError || roles.isError || teams.isError ? (
            <ListError
              error={users.error ?? roles.error ?? teams.error}
              onRetry={() => void Promise.all([users.refetch(), roles.refetch(), teams.refetch()])}
            />
          ) : (
            <UsersTable
              users={users.data.users}
              roles={roles.data.roles}
              teams={teams.data.teams}
            />
          )}
        </TabsContent>
        <TabsContent value="invites">
          {invites.isPending ? (
            <ListSkeleton label="Loading invites" />
          ) : invites.isError ? (
            <ListError error={invites.error} onRetry={() => void invites.refetch()} />
          ) : (
            <InvitesTable invites={invites.data.invites} />
          )}
        </TabsContent>
      </Tabs>
    </>
  );
}
