"use client";

import { can, worksProspects } from "@leadbase/shared";
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
} from "@leadbase/ui";
import {
  ArrowRight,
  CalendarCheck,
  CircleAlert,
  ShieldCheck,
  Users,
  ListChecks,
  UserRoundPlus,
  UserRoundSearch,
  PhoneOutgoing,
  RotateCcw,
  CalendarClock,
  CheckCheck,
  Inbox,
  Columns3,
  ChartColumn,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { useMe, type Me } from "@/lib/auth";
import { useHome, useHomeSourcing, type HomeSummary } from "@/lib/crm-api";
import { LeadMix, TeamTrend } from "./dashboard-charts";
import { DailyProgress } from "./daily-progress";
import { RecognitionSummary } from "./recognition-summary";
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

function today(): string {
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Asia/Kolkata",
  }).format(new Date());
}

type Metric = { icon: LucideIcon; label: string; value: number; href: string; tone?: "danger" };

/** Adapt to the number of metrics available to this role. */
function SummaryBand({ items, wide }: { items: Metric[]; wide?: boolean }) {
  return (
    <section
      aria-label="Summary"
      className="overflow-hidden rounded-card border border-border bg-surface"
    >
      <div
        className={cn(
          "grid grid-cols-1 gap-px bg-border min-[300px]:grid-cols-2",
          wide
            ? "md:grid-cols-5"
            : items.length === 4
              ? "md:grid-cols-4"
              : items.length === 3
                ? "sm:grid-cols-3"
                : "sm:grid-cols-2",
        )}
      >
        {items.map((item) => {
          const alert = item.tone === "danger" && item.value > 0;
          return (
            <Link
              key={item.label}
              href={item.href}
              className="group flex min-w-0 flex-col items-start justify-between gap-2 bg-surface p-3 transition-colors hover:bg-subtle focus-visible:-outline-offset-2 sm:gap-3 sm:p-5"
            >
              <span className="flex min-w-0 items-center gap-2 break-words text-sm font-medium text-text-muted">
                <item.icon
                  aria-hidden
                  className={cn(
                    "size-4 shrink-0 sm:size-5",
                    alert ? "text-danger" : "text-primary",
                  )}
                />
                {item.label}
              </span>
              <span
                className={cn(
                  "text-2xl font-semibold tabular-nums tracking-tight sm:text-3xl",
                  alert ? "text-danger" : "text-text",
                )}
              >
                {item.value}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

/** Lead-gen figures for people who work prospects; each opens exactly what it counts. */
function SourcingStats({ me }: { me: Me }) {
  const q = useHomeSourcing(true);
  if (q.isPending) return <ListSkeleton label="Loading your prospects" rows={1} />;
  if (q.isError) return <ListError error={q.error} onRetry={() => void q.refetch()} />;
  const h = q.data;
  const list = (qs: string) => `/sourcing/prospects/?${qs}`;
  return (
    <SummaryBand
      wide
      items={[
        {
          icon: PhoneOutgoing,
          label: "To call",
          value: h.toCall,
          href: list("view=mine&tab=to_call"),
        },
        { icon: RotateCcw, label: "Retry", value: h.retry, href: list("view=mine&tab=retry") },
        {
          icon: CalendarClock,
          label: "Next steps today",
          value: h.dueToday,
          href: list("view=mine&next=today"),
        },
        {
          icon: CircleAlert,
          label: "Overdue next steps",
          value: h.overdue,
          href: list("view=mine&next=overdue"),
          tone: "danger",
        },
        {
          icon: CheckCheck,
          label: "Worked today",
          value: h.workedToday,
          href: list(`act=worked&actBy=${me.user.id}&actFrom=${h.today}&actTo=${h.today}`),
        },
      ]}
    />
  );
}

/** One line's pipeline with only its own stages; a line picker when there are several. */
function Pipeline({ me, pipelines }: { me: Me; pipelines: HomeSummary["pipelines"] }) {
  const mine = me.user.businessLineIds?.find((id) => pipelines.some((p) => p.lineId === id));
  const [lineId, setLineId] = useState(mine ?? pipelines[0]?.lineId ?? "");
  const line = pipelines.find((p) => p.lineId === lineId) ?? pipelines[0];
  if (!line) return null;
  // Lost stages end the pipeline, so they are left out of it.
  const stages = line.stages.filter((st) => st.kind !== "lost");
  const max = Math.max(1, ...stages.map((st) => st.count));
  const total = stages.filter((st) => st.kind === "open").reduce((sum, st) => sum + st.count, 0);
  return (
    <Card aria-labelledby="funnel-title" className="min-w-0">
      <CardHeader className="justify-between border-b border-border">
        <div className="min-w-0">
          <CardTitle id="funnel-title" className="flex min-w-0 flex-wrap items-center gap-3">
            <Columns3 aria-hidden className="size-5 text-primary" />
            Pipeline
          </CardTitle>
          <p className="mt-1 text-13 text-text-muted">
            <span className="font-semibold tabular-nums text-text">{total}</span> open{" "}
            {total === 1 ? "lead" : "leads"} in this line
          </p>
        </div>
        <div className="flex items-center gap-2">
          {pipelines.length > 1 ? (
            <Select value={line.lineId} onValueChange={setLineId}>
              <SelectTrigger aria-label="Business line" className="w-auto max-w-full sm:max-w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pipelines.map((p) => (
                  <SelectItem key={p.lineId} value={p.lineId}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <Link
            href={`/leads/?view=board&line=${line.lineId}`}
            className="whitespace-nowrap text-13 font-medium text-primary hover:underline"
          >
            Open board
          </Link>
        </div>
      </CardHeader>
      <CardBody className="flex flex-col gap-4">
        {stages.map((st) => (
          <Link
            key={st.key}
            href={`/leads/?line=${line.lineId}&stage=${st.key}`}
            className="group grid grid-cols-[minmax(0,8.5rem)_1fr_2.25rem] items-center gap-3"
          >
            <span className="break-words text-sm text-text-muted group-hover:text-text">
              {st.label}
            </span>
            <span className="h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span
                className="block h-full rounded-full bg-primary motion-safe:transition-[width] motion-safe:duration-300"
                style={{ width: `${(st.count / max) * 100}%` }}
              />
            </span>
            <span className="text-right text-13 font-medium tabular-nums text-text">
              {st.count}
            </span>
          </Link>
        ))}
      </CardBody>
    </Card>
  );
}

function TaskList({ home }: { home: HomeSummary }) {
  if (!home.dueToday.length) {
    return (
      <div className="flex items-center gap-4 px-5 py-6">
        <CalendarCheck aria-hidden className="size-6 shrink-0 text-primary" />
        <p className="text-sm font-medium text-text">
          Nothing due today
          <span className="mt-1 block font-normal text-text-muted">
            New follow-ups and callbacks appear here.
          </span>
        </p>
      </div>
    );
  }
  return (
    <ul className="divide-y divide-border">
      {home.dueToday.map((t) => {
        const due = dueLabel(t.dueAt);
        const name = t.contact?.name ?? t.prospect?.name;
        const href = t.contact
          ? `/contacts/detail/?id=${t.contact.id}`
          : t.prospect
            ? `/sourcing/prospects/detail/?id=${t.prospect.id}`
            : null;
        return (
          <li key={t.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
            {name ? (
              <Avatar name={name} />
            ) : (
              <span
                aria-hidden
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-subtle text-text-muted"
              >
                <CalendarCheck className="size-4" />
              </span>
            )}
            <span className="min-w-0 flex-[1_1_10rem]">
              <span className="block break-words text-sm font-medium text-text">{t.title}</span>
              {name ? (
                href ? (
                  <Link
                    href={href}
                    className="block truncate text-13 text-text-muted hover:text-primary hover:underline"
                  >
                    {name}
                  </Link>
                ) : (
                  <span className="block truncate text-13 text-text-muted">{name}</span>
                )
              ) : null}
            </span>
            <Badge tone={due.overdue ? "danger" : "neutral"}>{due.text}</Badge>
          </li>
        );
      })}
    </ul>
  );
}

function Dashboard({ me }: { me: Me }) {
  const home = useHome();
  const canLeads = can(me.permissions, "leads.read");
  const supervises = can(me.permissions, "sourcing.manage");
  const sourcing = worksProspects(me.permissions, me.user.role.name);

  if (home.isPending) return <ListSkeleton label="Loading your day" rows={4} />;
  if (home.isError) return <ListError error={home.error} onRetry={() => void home.refetch()} />;
  const h = home.data;

  return (
    <div className="flex flex-col gap-6">
      {sourcing ? (
        <>
          <SourcingStats me={me} />
          <DailyProgress />
        </>
      ) : (
        <SummaryBand
          items={[
            {
              icon: CalendarCheck,
              label: "Due today",
              value: h.dueTodayCount ?? h.dueToday.length,
              href: "/tasks/?due=today",
            },
            {
              icon: CircleAlert,
              label: "Overdue tasks",
              value: h.overdue,
              href: "/tasks/?due=overdue",
              tone: "danger",
            },
            ...(canLeads
              ? [
                  {
                    icon: UserRoundPlus,
                    label: "New leads today",
                    value: h.newToday,
                    href: "/leads/?sort=-createdAt",
                  },
                ]
              : []),
            ...(canLeads && can(me.permissions, "leads.assign") && h.unassigned !== null
              ? [
                  {
                    icon: UserRoundSearch,
                    label: "Unassigned leads",
                    value: h.unassigned,
                    href: "/leads/?owner=none",
                    tone: "danger" as const,
                  },
                ]
              : []),
          ]}
        />
      )}

      <div
        className={cn(
          "grid items-start gap-6",
          canLeads && h.pipelines.length > 0 && "lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]",
        )}
      >
        {(canLeads && h.pipelines.length) || sourcing ? (
          <div className="grid min-w-0 gap-6 max-lg:order-last">
            {canLeads && h.pipelines.length > 0 ? <LeadMix pipelines={h.pipelines} /> : null}
            {canLeads && h.pipelines.length ? <Pipeline me={me} pipelines={h.pipelines} /> : null}

            {sourcing ? <RecognitionSummary /> : null}
          </div>
        ) : null}
        <div className="grid min-w-0 gap-6">
          <Card aria-labelledby="today-title">
            <CardHeader className="justify-between border-b border-border">
              <div className="min-w-0">
                <CardTitle id="today-title" className="flex items-center gap-2">
                  <ListChecks aria-hidden className="size-5 text-primary" />
                  Today&apos;s tasks
                </CardTitle>
                <p className="mt-1 text-13 text-text-muted">Follow-ups and callbacks, in IST</p>
              </div>
              <Link
                href="/tasks/"
                className="whitespace-nowrap text-13 font-medium text-primary hover:underline"
              >
                View all<span className="sr-only"> tasks</span>
              </Link>
            </CardHeader>
            <TaskList home={h} />
          </Card>
          {supervises ? <TeamTrend team={me.permissions["sourcing.manage"] === "team"} /> : null}
        </div>
      </div>
    </div>
  );
}

export function HomeView() {
  const me = useMe().data;
  const home = useHome();
  if (!me) return null;
  const firstName = me.user.name.split(" ")[0] ?? me.user.name;
  // "Set up your team" goes once there is more than one active person (11 Dec 2026).
  const isAdmin = can(me.permissions, "users.manage") && (home.data?.activeUsers ?? Infinity) <= 1;
  const worker = worksProspects(me.permissions, me.user.role.name);

  return (
    <>
      <PageHeader
        title={`${greeting()}, ${firstName}`}
        description={
          <span>
            {today()} · {me.user.role.name}
          </span>
        }
        actions={
          <>
            <Button asChild variant="secondary">
              <Link href="/tasks/">
                <CalendarCheck aria-hidden />
                Open tasks
              </Link>
            </Button>
            {worker ? (
              <Button asChild>
                <Link href="/sourcing/prospects/?view=mine">
                  <PhoneOutgoing aria-hidden />
                  My prospects
                </Link>
              </Button>
            ) : can(me.permissions, "sourcing.manage") ? (
              <Button asChild>
                <Link href="/team-performance/">
                  <ChartColumn aria-hidden />
                  Team performance
                </Link>
              </Button>
            ) : can(me.permissions, "inbox.reply") ? (
              <Button asChild>
                <Link href="/inbox/">
                  <Inbox aria-hidden />
                  Open inbox
                </Link>
              </Button>
            ) : can(me.permissions, "leads.read") ? (
              <Button asChild>
                <Link href="/leads/">View leads</Link>
              </Button>
            ) : null}
          </>
        }
      />

      {isAdmin ? (
        <Card aria-labelledby="setup-title" className="mb-5 border-primary-soft bg-primary-tint">
          <CardBody className="p-5">
            <h2 id="setup-title" className="text-base font-semibold text-text">
              Set up your team
            </h2>
            <p className="mt-1 text-sm text-text-muted">
              Leadbase is invite-only. Add colleagues and choose what each role can do.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Link
                href="/settings/users/"
                className="group flex items-center gap-3 rounded-input border border-border bg-surface p-4 shadow-xs transition-colors hover:border-primary"
              >
                <span className="flex size-10 items-center justify-center rounded-input bg-primary-tint text-primary">
                  <Users aria-hidden className="size-5" />
                </span>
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
                className="group flex items-center gap-3 rounded-input border border-border bg-surface p-4 shadow-xs transition-colors hover:border-primary"
              >
                <span className="flex size-10 items-center justify-center rounded-input bg-primary-tint text-primary">
                  <ShieldCheck aria-hidden className="size-5" />
                </span>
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
          </CardBody>
        </Card>
      ) : null}

      <Dashboard me={me} />
    </>
  );
}
