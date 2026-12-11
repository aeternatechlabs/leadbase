"use client";

import { worksProspects } from "@leadbase/shared";
import {
  Badge,
  Button,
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCaption,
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
  CircleOff,
  Clock,
  MailX,
  MoreHorizontal,
  ShieldAlert,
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
import { useHandOverPreview } from "@/lib/sourcing-api";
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
      u.status === "active" && u.id !== user.id && roleWorks(roles.find((r) => r.id === u.role.id)),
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
          if (roleWorks(current) && !roleWorks(next)) {
            setTo(TEAM_LEAD_DEFAULT);
            setPendingRole(roleId);
          } else update.mutate({ id: user.id, roleId });
        }}
      >
        <SelectTrigger
          className="h-8 w-44"
          aria-label={`Role for ${user.name}${isSelf ? " (you)" : ""}`}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {roles.map((r) => (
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
      <SelectTrigger className="h-8 w-44" aria-label={`Team for ${user.name}`}>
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
  // Role changes need a recent sign-in (MASTER-PLAN §8.1).
  const fresh = useFreshSession();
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
  return (
    <Table>
      <TableCaption>Leadbase users</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>Name</TableHead>
          <TableHead>Role</TableHead>
          <TableHead>Team</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Last sign-in</TableHead>
          <TableHead className="w-16">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {users.map((u) => {
          const isSelf = u.id === me?.user.id;
          return (
            <TableRow key={u.id}>
              <TableCell>
                <div className="font-medium">{u.name}</div>
                <div className="text-13 text-text-muted">{u.email}</div>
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
              <TableCell className="text-13 text-text-muted">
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
    <Table>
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
            <TableCell className="text-13 text-text-muted">{formatDateTime(i.expiresAt)}</TableCell>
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
        description="Invite colleagues, set their role and team, and remove access."
        actions={
          roles.data && teams.data ? (
            <InviteDialog roles={roles.data.roles} teams={teams.data.teams} />
          ) : null
        }
      />
      <FreshSessionNotice />
      <Tabs defaultValue="users">
        <TabsList>
          <TabsTrigger value="users">People</TabsTrigger>
          <TabsTrigger value="invites">Invites{pending ? ` (${pending} pending)` : ""}</TabsTrigger>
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
