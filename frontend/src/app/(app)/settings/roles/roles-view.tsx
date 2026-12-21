"use client";

import {
  adminOnlyPermissions,
  can,
  isScoped,
  type PermissionKey,
  type PermissionMap,
  type Scope,
} from "@leadbase/shared";
import {
  Badge,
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
  Switch,
  cn,
} from "@leadbase/ui";
import { Loader2, Lock, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { FreshSessionFields, FreshSessionNotice } from "@/components/fresh-session";
import { ListError, ListSkeleton } from "@/components/list-states";
import { ApiError } from "@/lib/api";
import { adminApi, keys, useApiMutation, useRoles, type Role } from "@/lib/admin-api";
import { useMe } from "@/lib/auth";
import {
  permissionDescriptions,
  permissionGroups,
  permissionLabels,
  scopeLabels,
} from "@/lib/permission-labels";

function CreateRoleDialog({ roles }: { roles: Role[] }) {
  const [open, setOpen] = useState(false);
  const [copyFrom, setCopyFrom] = useState("none");
  const [error, setError] = useState<string | undefined>();
  const create = useApiMutation(adminApi.createRole, {
    invalidate: [keys.roles],
    success: "Role created",
    fieldErrors: true,
  });

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name")).trim();
    if (name.length < 2) {
      setError("Use at least 2 characters.");
      return;
    }
    try {
      await create.mutateAsync({
        name,
        ...(copyFrom === "none" ? {} : { copyFromRoleId: copyFrom }),
      });
      setOpen(false);
      setCopyFrom("none");
      setError(undefined);
    } catch (err) {
      if (err instanceof ApiError) setError(err.details?.name?.[0] ?? err.message);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <Plus aria-hidden />
          New role
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New role</DialogTitle>
          <DialogDescription>
            Start empty or copy another role, then adjust its permissions.
          </DialogDescription>
        </DialogHeader>
        <form className="flex flex-col gap-4" onSubmit={(e) => void onSubmit(e)} noValidate>
          <Field id="role-name" label="Name" error={error}>
            <Input
              id="role-name"
              name="name"
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "role-name-error" : undefined}
            />
          </Field>
          <Field id="role-copy" label="Copy permissions from">
            <Select value={copyFrom} onValueChange={setCopyFrom}>
              <SelectTrigger id="role-copy">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Nothing (start empty)</SelectItem>
                {roles
                  .filter((r) => !r.locked)
                  .map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.name}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </Field>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? <Loader2 aria-hidden className="animate-spin" /> : null}
              Create role
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PermissionRow({
  permKey,
  value,
  disabled,
  onChange,
}: {
  permKey: PermissionKey;
  value: Scope | undefined;
  disabled: boolean;
  onChange: (scope: Scope | undefined) => void;
}) {
  const id = `perm-${permKey}`;
  const descId = `perm-${permKey}-desc`;
  const scoped = isScoped(permKey);
  return (
    <div className="flex min-h-11 items-start gap-3 border-b border-border px-4 py-2.5 last:border-0">
      <span className="flex min-h-6 items-center">
        <Switch
          id={id}
          checked={value !== undefined}
          disabled={disabled}
          aria-label={permissionLabels[permKey]}
          aria-describedby={descId}
          onCheckedChange={(checked) =>
            onChange(checked === true ? (scoped ? "own" : "all") : undefined)
          }
        />
      </span>
      <div className="min-w-0 flex-1">
        <label
          htmlFor={id}
          className={cn("block text-sm", disabled ? "text-text-muted" : "text-text")}
        >
          {permissionLabels[permKey]}
        </label>
        <span id={descId} className="mt-0.5 block text-13 text-text-muted">
          {permissionDescriptions[permKey]}
        </span>
      </div>
      {scoped && value !== undefined ? (
        <Select value={value} disabled={disabled} onValueChange={(v) => onChange(v as Scope)}>
          <SelectTrigger
            className="h-8 w-24 shrink-0 sm:w-28"
            aria-label={`Scope for ${permissionLabels[permKey]}`}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(scopeLabels) as Scope[]).map((s) => (
              <SelectItem key={s} value={s}>
                {scopeLabels[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
    </div>
  );
}

function RoleEditor({ role, canEdit }: { role: Role; canEdit: boolean }) {
  const [draft, setDraft] = useState<PermissionMap>(role.permissions);
  const save = useApiMutation(adminApi.setPermissions, {
    invalidate: [keys.roles],
    success: `${role.name} saved`,
  });
  const remove = useApiMutation(adminApi.deleteRole, {
    invalidate: [keys.roles],
    success: `${role.name} deleted`,
  });
  const dirty = JSON.stringify(draft) !== JSON.stringify(role.permissions);
  const readOnly = role.locked || !canEdit;

  function set(key: PermissionKey, scope: Scope | undefined) {
    setDraft((d) => {
      const next = { ...d };
      if (scope === undefined) delete next[key];
      else next[key] = scope;
      return next;
    });
  }

  return (
    <section aria-labelledby={`role-${role.id}`} className="@container flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-card border border-border bg-surface px-5 py-4 shadow-xs">
        <div>
          <h2
            id={`role-${role.id}`}
            className="flex items-center gap-2 text-lg font-semibold text-text"
          >
            {role.name}
            {role.system ? <Badge>Built-in</Badge> : null}
          </h2>
          <p className="mt-1 text-sm text-text-muted">
            {role.userCount} {role.userCount === 1 ? "user" : "users"}
            {role.locked ? " · Admins always have every permission." : ""}
          </p>
        </div>
        {!readOnly ? (
          <div className="flex flex-wrap items-center gap-2">
            {dirty ? <Badge tone="warning">Unsaved changes</Badge> : null}
            {!role.system ? (
              <Button
                variant="ghost"
                disabled={remove.isPending}
                onClick={() => remove.mutate(role.id)}
                className="text-danger hover:bg-danger-tint"
              >
                <Trash2 aria-hidden />
                Delete
              </Button>
            ) : null}
            <Button
              variant="secondary"
              disabled={!dirty || save.isPending}
              onClick={() => setDraft(role.permissions)}
            >
              Discard
            </Button>
            <Button
              disabled={!dirty || save.isPending}
              onClick={() => save.mutate({ id: role.id, permissions: draft })}
            >
              {save.isPending ? <Loader2 aria-hidden className="animate-spin" /> : null}
              Save changes
            </Button>
          </div>
        ) : null}
      </div>
      {!canEdit && !role.locked ? (
        <p className="text-13 text-text-muted">Only admins can change role permissions.</p>
      ) : null}
      <div className="grid gap-4 @3xl:grid-cols-2">
        {permissionGroups.map((group) => (
          <fieldset
            key={group.label}
            className="rounded-card border border-border bg-surface shadow-xs"
          >
            <legend className="sr-only">{group.label}</legend>
            <p
              aria-hidden
              className="border-b border-border bg-subtle px-4 py-2.5 text-13 font-medium text-text-muted"
            >
              {group.label}
            </p>
            {group.keys.map((key) => (
              <PermissionRow
                key={key}
                permKey={key}
                value={draft[key]}
                disabled={readOnly || adminOnlyPermissions.includes(key)}
                onChange={(scope) => set(key, scope)}
              />
            ))}
          </fieldset>
        ))}
      </div>
    </section>
  );
}

export function RolesView() {
  const roles = useRoles();
  const me = useMe().data;
  const canEdit = me ? can(me.permissions, "roles.manage") : false;
  const [selected, setSelected] = useState<string | null>(null);

  if (roles.isPending) return <ListSkeleton label="Loading roles" />;
  if (roles.isError) return <ListError error={roles.error} onRetry={() => void roles.refetch()} />;

  const list = roles.data.roles;
  const current = list.find((r) => r.id === selected) ?? list[0];

  return (
    <>
      <PageHeader
        title="Roles"
        description="What each role can do. Scope sets whose records: own, their team's, or all."
        actions={
          canEdit ? (
            <FreshSessionFields>
              <CreateRoleDialog roles={list} />
            </FreshSessionFields>
          ) : null
        }
      />
      {canEdit ? <FreshSessionNotice /> : null}
      <div className="@container">
        <div className="grid gap-6 @3xl:grid-cols-[220px_minmax(0,1fr)]">
          <nav
            aria-label="Roles"
            className="flex flex-row flex-wrap gap-1 rounded-card border border-border bg-surface p-1.5 shadow-xs @3xl:flex-col @3xl:flex-nowrap @3xl:gap-0.5"
          >
            {list.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setSelected(r.id)}
                aria-current={current?.id === r.id ? "true" : undefined}
                className={cn(
                  "flex h-9 items-center justify-between gap-3 rounded-[8px] px-3 text-left text-sm transition-colors duration-150",
                  current?.id === r.id
                    ? "bg-primary-tint font-semibold text-primary-ink ring-1 ring-inset ring-primary-soft"
                    : "text-text-muted hover:bg-subtle hover:text-text",
                )}
              >
                <span>{r.name}</span>
                {r.locked ? (
                  <Lock aria-label="Locked" className="size-3.5" />
                ) : (
                  <span className="text-13 text-text-muted">{r.userCount}</span>
                )}
              </button>
            ))}
          </nav>
          {current ? (
            <FreshSessionFields>
              <RoleEditor
                key={`${current.id}-${JSON.stringify(current.permissions)}`}
                role={current}
                canEdit={canEdit}
              />
            </FreshSessionFields>
          ) : null}
        </div>
      </div>
    </>
  );
}
