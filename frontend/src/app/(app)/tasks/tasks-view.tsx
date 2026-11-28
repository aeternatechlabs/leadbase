"use client";

import { EmptyState, Tabs, TabsList, TabsTrigger } from "@leadbase/ui";
import { CalendarCheck } from "lucide-react";
import { TaskItem } from "@/components/activity";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { useTasks } from "@/lib/crm-api";
import { useUrlState } from "@/lib/url-state";

const views = [
  { value: "mine", label: "All open" },
  { value: "overdue", label: "Overdue" },
  { value: "today", label: "Today" },
  { value: "upcoming", label: "Upcoming" },
  { value: "done", label: "Done" },
] as const;

const empty: Record<string, string> = {
  mine: "No open tasks. Add follow-ups and callbacks from a lead or contact.",
  overdue: "Nothing overdue.",
  today: "Nothing due today.",
  upcoming: "Nothing scheduled after today.",
  done: "No completed tasks yet.",
};

/** Your follow-ups and callbacks (§10). The view is in the URL so it survives a reload. */
export function TasksView() {
  const url = useUrlState();
  const view = views.some((v) => v.value === url.get("view")) ? url.get("view") : "mine";
  const tasks = useTasks(`view=${view}`);

  return (
    <>
      <PageHeader title="Tasks" description="Your follow-ups and callbacks, in IST." />
      <Tabs value={view} onValueChange={(v) => url.set({ view: v === "mine" ? null : v })}>
        <TabsList className="mb-4">
          {views.map((v) => (
            <TabsTrigger key={v.value} value={v.value}>
              {v.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {tasks.isPending ? (
        <ListSkeleton label="Loading tasks" />
      ) : tasks.isError ? (
        <ListError error={tasks.error} onRetry={() => void tasks.refetch()} />
      ) : tasks.data.tasks.length === 0 ? (
        <EmptyState icon={CalendarCheck} title="All clear" description={empty[view]} />
      ) : (
        <ul className="divide-y divide-border rounded-card border border-border bg-surface px-4">
          {tasks.data.tasks.map((t) => (
            <TaskItem key={t.id} task={t} showContact />
          ))}
        </ul>
      )}
    </>
  );
}
