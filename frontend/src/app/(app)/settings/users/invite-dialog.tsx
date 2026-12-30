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
  toast,
} from "@leadbase/ui";
import { Copy, Link, Loader2, UserPlus } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "@/lib/api";
import {
  adminApi,
  formatDateTime,
  keys,
  useApiMutation,
  type InviteInput,
  type Role,
  type Team,
} from "@/lib/admin-api";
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
  const [link, setLink] = useState<Awaited<ReturnType<typeof adminApi.createInviteLink>> | null>(
    null,
  );
  const [copyStatus, setCopyStatus] = useState("");
  const linkInput = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const invite = useApiMutation(
    async ({ delivery, ...input }: InviteInput & { delivery: "email" | "link" }) => {
      if (delivery === "link") {
        // Keep the activation URL in the dialog, outside the shared mutation cache.
        setLink(await adminApi.createInviteLink(input));
      } else {
        await adminApi.invite(input);
      }
    },
    { invalidate: [keys.invites], fieldErrors: true },
  );

  useEffect(() => {
    if (link) linkInput.current?.focus();
  }, [link]);

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.activationUrl);
      setCopyStatus("Link copied.");
    } catch {
      linkInput.current?.focus();
      linkInput.current?.select();
      setCopyStatus("Clipboard access is unavailable. Copy the selected link manually.");
    }
  }

  function reset(next: boolean) {
    if (!next && submitting.current) return;
    setOpen(next);
    if (!next) {
      setRoleId("");
      setExternal(false);
      setTeamId(NO_TEAM);
      setLineIds([]);
      setErrors({});
      setLink(null);
      setCopyStatus("");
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
    if (submitting.current) return;
    const submitter = (e.nativeEvent as SubmitEvent).submitter;
    const delivery = submitter?.getAttribute("value") === "link" ? "link" : "email";
    const email = String(new FormData(e.currentTarget).get("email")).trim();
    const next: Record<string, string | undefined> = {};
    if (!email) next.email = "Enter an email address.";
    if (!roleId) next.roleId = "Choose a role.";
    if (external && teamId === NO_TEAM) next.teamId = "Choose an active team.";
    if (external && !lineIds.length) next.businessLineIds = "Choose one or more business lines.";
    setErrors(next);
    if (Object.keys(next).length) return;
    submitting.current = true;
    try {
      await invite.mutateAsync({
        delivery,
        email,
        roleId,
        external,
        teamId: teamId === NO_TEAM ? null : teamId,
        businessLineIds: external || sellsProspects ? lineIds : [],
      });
    } catch (err) {
      if (err instanceof ApiError && err.details) {
        setErrors(Object.fromEntries(Object.entries(err.details).map(([k, v]) => [k, v?.[0]])));
      }
      return;
    } finally {
      submitting.current = false;
    }
    if (delivery === "email") {
      toast.success("Invite sent");
      reset(false);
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
          <DialogTitle>{link ? "Invite link created" : "Invite a colleague"}</DialogTitle>
          <DialogDescription>
            {link
              ? "Copy the link before closing and share it privately with the invited person."
              : "Send an invite email or create a link for a company Microsoft account."}
          </DialogDescription>
        </DialogHeader>
        {link ? (
          <div className="flex min-w-0 flex-col gap-4">
            <p className="break-words text-sm text-text">
              They sign in as <strong>{link.invite.email}</strong>. The link works once and expires{" "}
              {formatDateTime(link.invite.expiresAt)} IST.
            </p>
            <Field id="created-invite-link" label="Activation link">
              <Input
                id="created-invite-link"
                ref={linkInput}
                value={link.activationUrl}
                readOnly
                spellCheck={false}
              />
            </Field>
            <p role="status" className="text-sm text-text-muted">
              {copyStatus}
            </p>
            <DialogFooter>
              <Button variant="secondary" onClick={() => reset(false)} disabled={invite.isPending}>
                Done
              </Button>
              <Button onClick={() => void copyLink()}>
                <Copy aria-hidden />
                Copy link
              </Button>
            </DialogFooter>
          </div>
        ) : null}
        <form
          className={link ? "hidden" : "flex flex-col gap-5"}
          onSubmit={(e) => void onSubmit(e)}
          noValidate
        >
          <section aria-labelledby="invite-identity" className="flex flex-col gap-3">
            <h3 id="invite-identity" className="text-sm font-semibold text-text">
              Identity
            </h3>
            <Field
              id="invite-email"
              label="Work email"
              hint="Enter their Microsoft sign-in address. Company accounts can use a link without a mailbox."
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
            <Button
              type="button"
              variant="secondary"
              onClick={() => reset(false)}
              disabled={invite.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" value="email" disabled={invite.isPending}>
              {invite.isPending ? <Loader2 aria-hidden className="animate-spin" /> : null}
              Send invite
            </Button>
            {external ? null : (
              <Button type="submit" value="link" variant="secondary" disabled={invite.isPending}>
                <Link aria-hidden />
                Create invite link
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
