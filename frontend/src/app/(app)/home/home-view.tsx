"use client";

import { can, leadStageLabels } from "@leadbase/shared";
import { Button, cn } from "@leadbase/ui";
import { ArrowRight, CalendarCheck, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { useMe, type Me } from "@/lib/auth";
import { useHome } from "@/lib/crm-api";
import { dueLabel } from "@/lib/format";

function greeting(date = new Date()): string {
  const hour = Number(
    new Intl.DateTimeFormat("en-IN", {
      hour: "numeric",
      hour12: false,
      timeZone: "Asia/Kolkata",
    }).format(date),
  );
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function Stat({
  label,
  value,
  href,
  tone,
}: {
  label: string;
  value: number;
  href: string;
  tone?: "danger";
}) {
  return (
    <Link
      href={href}
      className="flex flex-col gap-1 rounded-card border border-border bg-surface p-4 transition-colors hover:border-primary"
    >
      <span className="text-13 text-text-muted">{label}</span>
      <span
        className={cn(
          "font-display text-3xl tabular-nums",
          tone === "danger" && value ? "text-danger" : "text-text",
        )}
      >
        {value}
      </span>
    </Link>
  );
}

function Dashboard({ me }: { me: Me }) {
  const home = useHome();
  const canLeads = can(me.permissions, "leads.read");

  if (home.isPending) return <ListSkeleton label="Loading your day" rows={4} />;
  if (home.isError) return <ListError error={home.error} onRetry={() => void home.refetch()} />;
  const h = home.data;
  const pipeline = h.funnel.filter((f) => !["lost", "nurture", "do_not_contact"].includes(f.stage));
  const max = Math.max(1, ...pipeline.map((f) => f.count));

  return (
    <div className="flex flex-col gap-6">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Due today" value={h.dueToday.length} href="/tasks/?due=today" />
        <Stat label="Overdue tasks" value={h.overdue} href="/tasks/?due=overdue" tone="danger" />
        {canLeads ? (
          <Stat label="New leads today" value={h.newToday} href="/leads/?stage=new" />
        ) : null}
        {h.unassigned !== null ? (
          <Stat
            label="Unassigned leads"
            value={h.unassigned}
            href="/leads/?owner=none"
            tone="danger"
          />
        ) : null}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section
          aria-labelledby="today-title"
          className="rounded-card border border-border bg-surface p-5"
        >
          <div className="mb-3 flex items-center justify-between">
            <h2 id="today-title" className="text-base font-semibold text-text">
              Today&apos;s tasks and callbacks
            </h2>
            <Link href="/tasks/" className="text-13 text-primary hover:underline">
              All tasks
            </Link>
          </div>
          {h.dueToday.length ? (
            <ul className="divide-y divide-border">
              {h.dueToday.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 py-2.5">
                  <span className="min-w-0">
                    <span className="block truncate text-sm text-text">{t.title}</span>
                    {t.contact ? (
                      <Link
                        href={`/contacts/detail/?id=${t.contact.id}`}
                        className="text-13 text-primary hover:underline"
                      >
                        {t.contact.name}
                      </Link>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-13 text-text-muted">{dueLabel(t.dueAt).text}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-2 text-13 text-text-muted">
              <CalendarCheck aria-hidden className="size-4" />
              Nothing due today.
            </p>
          )}
        </section>

        {canLeads ? (
          <section
            aria-labelledby="funnel-title"
            className="rounded-card border border-border bg-surface p-5"
          >
            <div className="mb-3 flex items-center justify-between">
              <h2 id="funnel-title" className="text-base font-semibold text-text">
                Pipeline
              </h2>
              <Link href="/leads/?view=board" className="text-13 text-primary hover:underline">
                Open the board
              </Link>
            </div>
            <ul className="flex flex-col gap-2">
              {pipeline.map((f) => (
                <li key={f.stage}>
                  <Link
                    href={`/leads/?stage=${f.stage}`}
                    className="group grid grid-cols-[9rem_1fr_2.5rem] items-center gap-3"
                  >
                    <span className="text-13 text-text group-hover:text-primary">
                      {leadStageLabels[f.stage]}
                    </span>
                    <span className="h-2 rounded-full bg-subtle" aria-hidden>
                      <span
                        className="block h-2 rounded-full bg-primary"
                        style={{ width: `${(f.count / max) * 100}%` }}
                      />
                    </span>
                    <span className="text-right text-13 tabular-nums text-text">{f.count}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}

export function HomeView() {
  const me = useMe().data;
  if (!me) return null;
  const firstName = me.user.name.split(" ")[0] ?? me.user.name;
  const isAdmin = can(me.permissions, "users.manage");
  const worksLeads = can(me.permissions, "leads.write");

  return (
    <>
      <PageHeader
        title={`${greeting()}, ${firstName}`}
        description={`Signed in as ${me.user.role.name}.`}
      />

      {isAdmin ? (
        <section
          aria-labelledby="setup-title"
          className="mb-6 rounded-card border border-border bg-surface p-6"
        >
          <h2 id="setup-title" className="text-base font-semibold text-text">
            Set up your team
          </h2>
          <p className="mt-1 text-sm text-text-muted">
            Leadbase is invite-only. Add colleagues and choose what each role can do.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Link
              href="/settings/users/"
              className="group flex items-center gap-3 rounded-input border border-border p-4 transition-colors hover:border-primary hover:bg-primary-tint"
            >
              <Users aria-hidden className="size-5 text-primary" />
              <span className="flex-1">
                <span className="block text-sm font-medium text-text">Invite colleagues</span>
                <span className="block text-13 text-text-muted">They sign in with Microsoft</span>
              </span>
              <ArrowRight
                aria-hidden
                className="size-4 text-text-muted transition-transform group-hover:translate-x-0.5"
              />
            </Link>
            <Link
              href="/settings/roles/"
              className="group flex items-center gap-3 rounded-input border border-border p-4 transition-colors hover:border-primary hover:bg-primary-tint"
            >
              <ShieldCheck aria-hidden className="size-5 text-primary" />
              <span className="flex-1">
                <span className="block text-sm font-medium text-text">Review roles</span>
                <span className="block text-13 text-text-muted">
                  Permissions with own, team or all scope
                </span>
              </span>
              <ArrowRight
                aria-hidden
                className="size-4 text-text-muted transition-transform group-hover:translate-x-0.5"
              />
            </Link>
          </div>
        </section>
      ) : null}

      <Dashboard me={me} />
      {!worksLeads ? null : (
        <p className="mt-6 text-13 text-text-muted">
          Website enquiries are assigned round-robin to colleagues who are on duty.{" "}
          <Button asChild variant="link" size="sm">
            <Link href="/leads/?owner=me">See my leads</Link>
          </Button>
        </p>
      )}
    </>
  );
}
