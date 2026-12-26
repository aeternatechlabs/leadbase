"use client";

import { Button, Input, SettingsCard, toast } from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Loader2 } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import {
  salesRoutingKey,
  saveSalesRouting,
  useSalesRouting,
  type RoutingLine,
  type RoutingMode,
  type RoutingUser,
} from "@/lib/sales-routing-api";

const modeLabels: Record<RoutingMode, string> = {
  one_person: "One person",
  round_robin: "Round robin",
  unassigned: "Leave unassigned",
};

function RoutingCard({ initial, users }: { initial: RoutingLine; users: RoutingUser[] }) {
  const queryClient = useQueryClient();
  const [line, setLine] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();

  function setMode(mode: RoutingMode) {
    setLine((current) => ({
      ...current,
      mode,
      userIds:
        mode === "unassigned"
          ? []
          : mode === "one_person"
            ? current.userIds.slice(0, 1)
            : current.userIds,
    }));
  }

  function toggleUser(id: string) {
    setLine((current) => ({
      ...current,
      userIds: current.userIds.includes(id)
        ? current.userIds.filter((userId) => userId !== id)
        : current.mode === "one_person"
          ? [id]
          : [...current.userIds, id],
    }));
  }

  function move(index: number, direction: -1 | 1) {
    const next = [...line.userIds];
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    setLine({ ...line, userIds: next });
  }

  async function save() {
    if (line.mode === "one_person" && line.userIds.length !== 1)
      return setError("Choose exactly one person.");
    if (line.mode === "round_robin" && !line.userIds.length)
      return setError("Choose at least one person for round robin.");
    if (
      !Number.isInteger(line.firstResponseHours) ||
      line.firstResponseHours < 1 ||
      line.firstResponseHours > 24
    )
      return setError("First response must be from 1 to 24 working hours.");
    setError(undefined);
    setPending(true);
    try {
      await saveSalesRouting(line);
      await queryClient.invalidateQueries({ queryKey: salesRoutingKey });
      toast.success(`${line.name} routing saved`);
    } catch (cause) {
      toastError(cause);
    } finally {
      setPending(false);
    }
  }

  const selected = line.userIds.flatMap((id) => {
    const user = users.find((candidate) => candidate.id === id);
    return user ? [user] : [];
  });

  return (
    <SettingsCard
      title={line.name}
      description={
        line.active
          ? "Choose who receives new enquiries for this business line."
          : "This business line is inactive."
      }
    >
      <div className="flex flex-col gap-5 px-5 py-4">
        {line.warnings.length || error ? (
          <div
            role="alert"
            className="rounded-input bg-warning-tint px-3 py-2 text-13 text-warning"
          >
            {error ?? line.warnings.join(" ")}
          </div>
        ) : null}
        <label className="flex max-w-sm flex-col gap-1.5 text-13 font-medium text-text">
          Routing mode
          <select
            aria-label={`${line.name} routing mode`}
            value={line.mode}
            onChange={(event) => setMode(event.target.value as RoutingMode)}
            className="h-10 rounded-input border border-border-control bg-surface px-3 text-14 text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {Object.entries(modeLabels).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>

        {line.mode !== "unassigned" ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="text-13 font-medium text-text">Eligible people</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {users.map((user) => (
                <label
                  key={user.id}
                  className="flex min-h-11 items-center gap-2 rounded-input border border-border px-3 py-2 text-14 text-text"
                >
                  <input
                    type={line.mode === "one_person" ? "radio" : "checkbox"}
                    name={line.mode === "one_person" ? `owner-${line.id}` : undefined}
                    checked={line.userIds.includes(user.id)}
                    onChange={() => toggleUser(user.id)}
                  />
                  <span className="min-w-0 flex-1 truncate">{user.name}</span>
                  <span className="text-12 text-text-muted">
                    {user.onDuty ? "On duty" : "Off duty"}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : (
          <p className="max-w-prose text-14 text-text-muted">
            New leads stay unassigned. People who can assign leads receive the notification and
            triage task.
          </p>
        )}

        {line.mode === "round_robin" && selected.length ? (
          <div>
            <p className="mb-2 text-13 font-medium text-text">Round-robin order</p>
            <ol className="flex max-w-lg flex-col gap-1.5">
              {selected.map((user, index) => (
                <li
                  key={user.id}
                  className="flex min-h-11 items-center gap-2 rounded-input bg-subtle px-3 text-14 text-text"
                >
                  <span className="w-5 tabular-nums text-text-muted">{index + 1}</span>
                  <span className="min-w-0 flex-1 truncate">{user.name}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Move ${user.name} up`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Move ${user.name} down`}
                    disabled={index === selected.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                </li>
              ))}
            </ol>
          </div>
        ) : null}

        <label className="flex max-w-xs flex-col gap-1.5 text-13 font-medium text-text">
          First response deadline
          <span className="font-normal text-text-muted">Working hours, from 1 to 24.</span>
          <Input
            aria-label={`${line.name} first response hours`}
            type="number"
            min={1}
            max={24}
            value={line.firstResponseHours}
            onChange={(event) =>
              setLine({ ...line, firstResponseHours: Number(event.target.value) })
            }
          />
        </label>
        <div>
          <Button type="button" disabled={pending || !line.active} onClick={() => void save()}>
            {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}Save {line.name}
          </Button>
        </div>
      </div>
    </SettingsCard>
  );
}

export function SalesRoutingView() {
  const query = useSalesRouting();
  return (
    <>
      <PageHeader
        title="Sales routing"
        description="Assign new enquiries by business line and set the first-response deadline."
      />
      {query.isPending ? (
        <ListSkeleton label="Loading sales routing" />
      ) : query.isError ? (
        <ListError error={query.error} onRetry={() => void query.refetch()} />
      ) : !query.data.lines.length ? (
        <div className="max-w-2xl rounded-card border border-border bg-surface px-5 py-8">
          <h2 className="text-16 font-semibold text-text">No business lines</h2>
          <p className="mt-1 text-14 text-text-muted">
            Create a business line before configuring enquiry routing.
          </p>
        </div>
      ) : (
        <div className="flex max-w-3xl flex-col gap-5">
          {query.data.lines.map((line) => (
            <RoutingCard key={line.id} initial={line} users={query.data.users} />
          ))}
        </div>
      )}
    </>
  );
}
