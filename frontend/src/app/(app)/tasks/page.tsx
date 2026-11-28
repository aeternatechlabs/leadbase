import type { Metadata } from "next";
import { Suspense } from "react";
import { ListSkeleton } from "@/components/list-states";
import { TasksView } from "./tasks-view";

export const metadata: Metadata = { title: "Tasks" };

export default function TasksPage() {
  return (
    <Suspense fallback={<ListSkeleton label="Loading tasks" />}>
      <TasksView />
    </Suspense>
  );
}
