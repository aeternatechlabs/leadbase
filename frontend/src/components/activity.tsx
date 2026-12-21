"use client";

import { taskTypeLabels, taskTypes, type TaskType } from "@leadbase/shared";
import {
  Button,
  Field,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Check, Loader2, MessageSquareText } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toastError } from "@/lib/admin-api";
import { crmApi, crmKeys, useTasks, useTimeline, type Task } from "@/lib/crm-api";
import { dueLabel, formatDateTime, fromLocalInput } from "@/lib/format";
import { ListError, ListSkeleton } from "./list-states";

/** Adds a note to a contact (and lead). Notes appear on the timeline (§10). */
export function NoteForm({ contactId, leadId }: { contactId: string; leadId?: string }) {
  const qc = useQueryClient();
  const [body, setBody] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) {
      setError("Write the note.");
      return;
    }
    setPending(true);
    try {
      await crmApi.addNote({ contactId, leadId: leadId ?? null, body: body.trim() });
      setBody("");
      setError(undefined);
      await qc.invalidateQueries({ queryKey: crmKeys.timeline(contactId) });
      toast.success("Note added");
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate className="flex flex-col gap-2">
      <Field id="note-body" label="Add a note" error={error}>
        <textarea
          id="note-body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={3}
          maxLength={5000}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "note-body-error" : undefined}
          className="w-full rounded-input border border-border-control bg-surface px-3 py-2 text-sm text-text aria-invalid:border-danger"
        />
      </Field>
      <div>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
          Save note
        </Button>
      </div>
    </form>
  );
}

/** Creates a follow-up or callback task for a contact (§10). */
export function TaskForm({ contactId, leadId }: { contactId: string; leadId?: string }) {
  const qc = useQueryClient();
  const [type, setType] = useState<TaskType>("follow_up");
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [errors, setErrors] = useState<{ title?: string; due?: string }>({});
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const next: typeof errors = {};
    if (title.trim().length < 2) next.title = "Give the task a title.";
    if (!due) next.due = "Choose when it is due.";
    setErrors(next);
    if (Object.keys(next).length) return;
    setPending(true);
    try {
      await crmApi.createTask({
        contactId,
        leadId: leadId ?? null,
        type,
        title: title.trim(),
        dueAt: fromLocalInput(due),
      });
      setTitle("");
      setDue("");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["tasks"] }),
        qc.invalidateQueries({ queryKey: crmKeys.timeline(contactId) }),
        qc.invalidateQueries({ queryKey: crmKeys.home }),
      ]);
      toast.success("Task added");
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    // A container query, not a screen one: the form sits in a narrow side column on lead pages,
    // where type and task side by side cut the task field off.
    <form onSubmit={(e) => void onSubmit(e)} noValidate className="@container flex flex-col gap-3">
      <div className="grid gap-3 @md:grid-cols-[10rem_1fr]">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="task-type">Type</Label>
          <Select value={type} onValueChange={(v) => setType(v as TaskType)}>
            <SelectTrigger id="task-type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {taskTypes.map((t) => (
                <SelectItem key={t} value={t}>
                  {taskTypeLabels[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Field id="task-title" label="Task" error={errors.title}>
          <Input
            id="task-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
            placeholder="For example: call back about the quote"
            aria-invalid={errors.title ? true : undefined}
            aria-describedby={errors.title ? "task-title-error" : undefined}
          />
        </Field>
      </div>
      <Field id="task-due" label="Due (IST)" error={errors.due}>
        <Input
          id="task-due"
          type="datetime-local"
          value={due}
          onChange={(e) => setDue(e.target.value)}
          className="max-w-xs"
          aria-invalid={errors.due ? true : undefined}
          aria-describedby={errors.due ? "task-due-error" : undefined}
        />
      </Field>
      <div>
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? (
            <Loader2 aria-hidden className="animate-spin" />
          ) : (
            <CalendarClock aria-hidden />
          )}
          Add task
        </Button>
      </div>
    </form>
  );
}

/** One task row with a done toggle. */
export function TaskItem({ task, showContact = false }: { task: Task; showContact?: boolean }) {
  const qc = useQueryClient();
  const [pending, setPending] = useState(false);
  const due = dueLabel(task.dueAt);
  const done = task.status === "done";

  async function toggle() {
    setPending(true);
    try {
      await crmApi.updateTask({ id: task.id, status: done ? "open" : "done" });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["tasks"] }),
        qc.invalidateQueries({ queryKey: crmKeys.home }),
      ]);
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <li className="flex items-start gap-3 py-2.5">
      <button
        type="button"
        onClick={() => void toggle()}
        disabled={pending}
        aria-pressed={done}
        aria-label={done ? `Reopen ${task.title}` : `Mark ${task.title} done`}
        className={cn(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors",
          done
            ? "border-success bg-success text-on-primary"
            : "border-border-control hover:border-primary",
        )}
      >
        {done ? <Check aria-hidden className="size-3.5" strokeWidth={3} /> : null}
      </button>
      <div className="min-w-0 flex-1">
        <p className={cn("text-sm", done ? "text-text-muted line-through" : "text-text")}>
          <span className="sr-only">{taskTypeLabels[task.type]}: </span>
          {task.title}
        </p>
        <p className="text-13 text-text-muted">
          <span aria-hidden>{taskTypeLabels[task.type]} · </span>
          <span className={cn(!done && due.overdue && "font-medium text-danger")}>
            {done ? `Done ${formatDateTime(task.completedAt)}` : due.text}
          </span>
          {showContact && task.contact ? (
            <>
              {" · "}
              <a
                href={`/contacts/detail/?id=${task.contact.id}`}
                className="text-primary hover:underline"
              >
                {task.contact.name}
              </a>
            </>
          ) : null}
        </p>
      </div>
    </li>
  );
}

/** Open tasks for one contact, newest due first. */
export function ContactTasks({ contactId }: { contactId: string }) {
  const tasks = useTasks(`assignee=any&contactId=${contactId}`);
  if (tasks.isPending) return <ListSkeleton label="Loading tasks" rows={2} />;
  if (tasks.isError) return <ListError error={tasks.error} onRetry={() => void tasks.refetch()} />;
  if (!tasks.data.tasks.length) return <p className="text-13 text-text-muted">No open tasks.</p>;
  return (
    <ul className="divide-y divide-border">
      {tasks.data.tasks.map((t) => (
        <TaskItem key={t.id} task={t} />
      ))}
    </ul>
  );
}

const kindLabel: Record<string, string> = {
  note: "Note",
  task: "Task",
  stage: "Stage",
  consent: "Consent",
};

/** The contact's full timeline (§10): notes, tasks, stage changes and consent changes. */
export function Timeline({ contactId }: { contactId: string }) {
  const timeline = useTimeline(contactId);
  if (timeline.isPending) return <ListSkeleton label="Loading the timeline" rows={3} />;
  if (timeline.isError)
    return <ListError error={timeline.error} onRetry={() => void timeline.refetch()} />;
  if (!timeline.data.items.length)
    return (
      <p className="flex items-center gap-2 text-13 text-text-muted">
        <MessageSquareText aria-hidden className="size-4" />
        Nothing yet. Notes, tasks and changes appear here.
      </p>
    );
  return (
    <ol className="relative flex min-w-0 flex-col gap-4 border-l border-border pl-5">
      {timeline.data.items.map((item) => (
        <li key={item.id} className="relative min-w-0">
          <span
            aria-hidden
            className="absolute -left-[25px] top-1.5 size-2.5 rounded-full border-2 border-surface bg-primary"
          />
          {/* A consent record carries a WhatsApp id, one long unbroken word, so every line in the
              timeline breaks inside the column instead of running under the next one. */}
          <p className="text-sm font-medium text-text [overflow-wrap:anywhere]">
            <span className="sr-only">{kindLabel[item.kind] ?? item.kind}: </span>
            {item.title}
          </p>
          {item.detail ? (
            <p className="whitespace-pre-line text-13 text-text-muted [overflow-wrap:anywhere]">
              {item.detail}
            </p>
          ) : null}
          <p className="text-xs text-text-muted">
            {formatDateTime(item.at)}
            {item.by ? ` · ${item.by}` : ""}
          </p>
        </li>
      ))}
    </ol>
  );
}
