"use client";

import { can } from "@leadbase/shared";
import { EmptyState } from "@leadbase/ui";
import { ArrowRight, CalendarCheck, ShieldCheck, Users } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/app-shell";
import { useMe } from "@/lib/auth";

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

export function HomeView() {
  const me = useMe().data;
  if (!me) return null;
  const firstName = me.user.name.split(" ")[0] ?? me.user.name;
  const isAdmin = can(me.permissions, "users.manage");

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

      <EmptyState
        icon={CalendarCheck}
        title="Your day starts here"
        description="Today's tasks, callbacks, handoffs and calls will appear here once contacts and leads are added."
      />
    </>
  );
}
