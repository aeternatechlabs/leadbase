"use client";

import { languageLabels, states, websiteRuleLabels, type Language } from "@leadbase/shared";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
} from "@leadbase/ui";
import { Loader2, MessageSquarePlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { weekdayList } from "@/components/weekday-picker";
import { useApiMutation } from "@/lib/admin-api";
import { sourcingApi, sourcingKeys, useMyProfile } from "@/lib/sourcing-api";

/** "Request a change" (OUTREACH-BLUEPRINT §3.4): a task for the team's managers, or the admins. */
function RequestChange() {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string>();
  const send = useApiMutation(sourcingApi.requestChange, {
    invalidate: [sourcingKeys.myProfile],
    success: "Request sent to your manager",
  });

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!message.trim()) {
      setError("Say what you would like changed.");
      return;
    }
    await send.mutateAsync(message.trim()).then(
      () => {
        setMessage("");
        setError(undefined);
        setOpen(false);
      },
      () => undefined,
    );
  }

  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        <MessageSquarePlus aria-hidden />
        Request a change
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Request a change</DialogTitle>
            <DialogDescription>
              Your team&apos;s managers get a task to review your targeting. If your team has no
              manager, the admins get it.
            </DialogDescription>
          </DialogHeader>
          <form id="change-request" onSubmit={(e) => void onSubmit(e)} noValidate>
            <Field id="change-message" label="What should change?" error={error}>
              <textarea
                id="change-message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                rows={4}
                maxLength={1000}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "change-message-error" : undefined}
                className="w-full rounded-input border border-border-control bg-surface px-3 py-2 text-sm text-text"
              />
            </Field>
          </form>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="change-request" disabled={send.isPending}>
              {send.isPending ? <Loader2 aria-hidden className="animate-spin" /> : null}
              Send request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The employee's own targeting, read-only, on their Prospects page (§3.4). */
export function MyTargeting() {
  const profile = useMyProfile().data?.profile;
  if (!profile) return null;
  return (
    <details className="mb-4 rounded-card border border-border bg-surface px-4 py-3 shadow-xs">
      <summary className="flex min-h-10 cursor-pointer flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium text-text">Your targeting</span>
        <span className="text-13 text-text-muted">
          {profile.allowance} new a day · {profile.shiftStart}–{profile.shiftEnd} ·{" "}
          {weekdayList(profile.workingDays)}
          {profile.automatic ? "" : " · Automatic assignment off"}
        </span>
      </summary>
      <div className="mt-3 grid gap-3 border-t border-border pt-3">
        <dl className="grid gap-x-6 gap-y-2 text-13 sm:grid-cols-3">
          <div>
            <dt className="text-text-muted">Team</dt>
            <dd className="text-text">{profile.team?.name ?? "No team"}</dd>
          </div>
          <div>
            <dt className="text-text-muted">Holding capacity</dt>
            <dd className="text-text">{profile.holding} untouched</dd>
          </div>
          <div>
            <dt className="text-text-muted">Languages</dt>
            <dd className="text-text">
              {profile.languages.length
                ? profile.languages.map((l) => languageLabels[l as Language] ?? l).join(", ")
                : "None set"}
            </dd>
          </div>
        </dl>
        <ul className="grid gap-2">
          {profile.shares.map((s) => (
            <li key={s.lineId} className="rounded-input border border-border px-3 py-2 text-13">
              <p className="font-medium text-text">
                {s.lineName} · {s.share}%
              </p>
              <p className="text-text-muted">
                {s.states.length
                  ? s.states
                      .map((x) =>
                        x.districts.length
                          ? `${x.districts.join(", ")} (${states[x.code]})`
                          : states[x.code],
                      )
                      .join("; ")
                  : "Any location"}{" "}
                · {s.industries.length ? s.industries.join(", ") : "All industries"} ·{" "}
                {websiteRuleLabels[s.websiteRule as keyof typeof websiteRuleLabels] ??
                  s.websiteRule}
                {s.keywords.length ? ` · Keywords: ${s.keywords.join(", ")}` : ""}
              </p>
            </li>
          ))}
        </ul>
        {profile.leaveDays.length ? (
          <p className="text-13 text-text-muted">Leave: {profile.leaveDays.join(", ")}</p>
        ) : null}
        <div>
          <RequestChange />
        </div>
      </div>
    </details>
  );
}
