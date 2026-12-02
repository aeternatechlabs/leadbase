"use client";

import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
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
import { useMe } from "@/lib/auth";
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

function RoleCell({ user, roles, isSelf }: { user: User; roles: Role[]; isSelf: boolean }) {
  const update = useApiMutation(adminApi.updateUser, {
    invalidate: [keys.users, keys.roles],
    success: "Role updated",
  });
  if (user.isBreakGlass) {
    return (
      <Badge tone="warning">
        <ShieldAlert aria-hidden />
        Break-glass admin
      </Badge>
    );
  }
  return (
    <Select
      value={user.role.id}
      disabled={update.isPending || user.status !== "active"}
      onValueChange={(roleId) => update.mutate({ id: user.id, roleId })}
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

function UserActions({ user, isSelf }: { user: User; isSelf: boolean }) {
  const deactivate = useApiMutation(adminApi.deactivate, {
    invalidate: [keys.users],
    success: `${user.name} deactivated and signed out`,
  });
  const reactivate = useApiMutation(adminApi.reactivate, {
    invalidate: [keys.users],
    success: `${user.name} reactivated`,
  });
  if (isSelf) return <span className="text-13 text-text-muted">You</span>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Actions for ${user.name}`}>
          <MoreHorizontal aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {user.status === "active" ? (
          <DropdownMenuItem
            onSelect={() => deactivate.mutate(user.id)}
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
                <RoleCell user={u} roles={roles} isSelf={isSelf} />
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
                <UserActions user={u} isSelf={isSelf} />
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
