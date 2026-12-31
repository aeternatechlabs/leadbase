"use client";

import {
  Badge,
  Button,
  EmptyState,
  Table,
  TableBody,
  TableCaption,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@leadbase/ui";
import { CalendarDays, CircleAlert, Loader2, RotateCcw, TriangleAlert } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { formatDate, formatDateTime } from "@/lib/format";
import { sourcingApi, useDailyPlan, type DailyPlanRun } from "@/lib/sourcing-api";
import { toast } from "@leadbase/ui";
import { toastError } from "@/lib/admin-api";

const number = new Intl.NumberFormat("en-IN");

const statusLook: Record<
  string,
  { label: string; tone: "success" | "danger" | "warning" | "info" | "neutral" }
> = {
  complete: { label: "Complete", tone: "success" },
  running: { label: "Running", tone: "info" },
  starting: { label: "Starting", tone: "info" },
  importing: { label: "Importing", tone: "info" },
  pending: { label: "Pending", tone: "neutral" },
  partial: { label: "Partial result", tone: "warning" },
  failed: { label: "Run failed", tone: "danger" },
  timed_out: { label: "Timed out", tone: "danger" },
  refused: { label: "Not started", tone: "danger" },
  budget_used: { label: "Budget used", tone: "warning" },
  cooldown: { label: "Cooldown", tone: "neutral" },
  exhausted: { label: "Resting", tone: "neutral" },
  blocked: { label: "Blocked", tone: "warning" },
  not_planned: { label: "Not planned", tone: "neutral" },
};

function Status({ status }: { status: string }) {
  const look = statusLook[status] ?? { label: status, tone: "neutral" as const };
  return <Badge tone={look.tone}>{look.label}</Badge>;
}

function RunRow({ run }: { run: DailyPlanRun }) {
  const qc = useQueryClient();
  const [retrying, setRetrying] = useState(false);

  async function retry() {
    setRetrying(true);
    try {
      await sourcingApi.retryPlanRun(run.id);
      await qc.invalidateQueries({ queryKey: ["sourcing", "daily-plan"] });
      toast.success("Planner run restarted");
    } catch (error) {
      toastError(error);
    } finally {
      setRetrying(false);
    }
  }

  return (
    <div className="grid gap-1 border-t border-border py-2 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-2">
        <Status status={run.status} />
        <span className="text-13 text-text-muted">{formatDateTime(run.createdAt)}</span>
        {run.retryable ? (
          <Button size="sm" variant="secondary" disabled={retrying} onClick={() => void retry()}>
            {retrying ? (
              <Loader2 aria-hidden className="animate-spin" />
            ) : (
              <RotateCcw aria-hidden />
            )}
            Retry
          </Button>
        ) : null}
      </div>
      <p className="text-13 text-text-muted">
        {number.format(run.created)} usable from {number.format(run.placesFound)} found ·{" "}
        {run.spendUsd === null
          ? run.heldUsd
            ? `Up to $${run.heldUsd.toFixed(2)} held`
            : "Spend pending"
          : `$${run.spendUsd.toFixed(2)} spent`}
      </p>
      {run.error ? <p className="text-13 text-danger">{run.error}</p> : null}
    </div>
  );
}

export function DailyPlanView() {
  const plan = useDailyPlan();

  if (plan.isPending) return <ListSkeleton label="Loading daily plan" rows={6} />;
  if (plan.isError) return <ListError error={plan.error} onRetry={() => void plan.refetch()} />;

  const data = plan.data;
  const totals = data.teams
    .flatMap((team) => team.employees)
    .reduce(
      (sum, employee) => ({
        allowance: sum.allowance + employee.allowance,
        assigned: sum.assigned + employee.preAssigned,
        filled: sum.filled + employee.filledFromPool + employee.bought,
        short: sum.short + employee.short,
      }),
      { allowance: 0, assigned: 0, filled: 0, short: 0 },
    );

  return (
    <>
      <PageHeader
        title="Daily plan"
        description={
          data.day
            ? `${formatDate(`${data.day}T12:00:00+05:30`)} · human lead generation`
            : "The next working-day plan will appear after the planning run."
        }
        actions={<Status status={data.status} />}
      />

      {data.status === "not_planned" ? (
        <EmptyState
          icon={CalendarDays}
          title="No daily plan yet"
          description="Leadbase plans at 18:30 on the previous working day, then checks again at 07:00."
        />
      ) : (
        <div className="flex flex-col gap-6">
          <section
            aria-label="Plan totals"
            className="grid gap-px overflow-hidden rounded-card border border-border bg-border sm:grid-cols-3"
          >
            {[
              ["Daily allowance", totals.allowance],
              ["Assignment slots used", totals.assigned],
              ["Available to assign", totals.filled],
              ["Sourcing shortfall", totals.short],
            ].map(([label, value]) => (
              <div key={label} className="bg-surface px-4 py-3 sm:px-5 sm:py-4">
                <p className="text-sm text-text-muted">{label}</p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">
                  {number.format(Number(value))}
                </p>
              </div>
            ))}
          </section>

          <TableCard
            title="Teams and employees"
            description={`Allowance and coverage for ${data.day ?? "the selected working day"}.`}
          >
            <Table framed={false}>
              <TableCaption>
                Allowance, carryover, pre-assigned work, pool coverage, bought prospects and
                shortage for every eligible employee
              </TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead>Team / employee</TableHead>
                  <TableHead className="text-right">Allowance</TableHead>
                  <TableHead className="text-right">Carryover</TableHead>
                  <TableHead className="text-right">Assignment slots used</TableHead>
                  <TableHead className="text-right">Available from pool</TableHead>
                  <TableHead className="text-right">Available from plan imports</TableHead>
                  <TableHead className="text-right">Short</TableHead>
                  <TableHead>Reason</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.teams.flatMap((team) =>
                  team.employees.map((employee, index) => (
                    <TableRow key={employee.id}>
                      <TableCell className="min-w-48">
                        {index === 0 ? (
                          <span className="block text-13 font-medium text-text-muted">
                            {team.name}
                          </span>
                        ) : null}
                        <span className="font-medium text-text">{employee.name}</span>
                      </TableCell>
                      {[
                        employee.allowance,
                        employee.carryover,
                        employee.preAssigned,
                        employee.filledFromPool,
                        employee.bought,
                        employee.short,
                      ].map((value, valueIndex) => (
                        <TableCell key={valueIndex} className="text-right tabular-nums">
                          {number.format(value)}
                        </TableCell>
                      ))}
                      <TableCell className="max-w-64 whitespace-normal">
                        {employee.shortageReason ? (
                          <span className="inline-flex items-start gap-1.5 text-13 text-warning-text">
                            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                            {employee.shortageReason}
                          </span>
                        ) : (
                          <span className="text-text-muted">Covered</span>
                        )}
                      </TableCell>
                    </TableRow>
                  )),
                )}
              </TableBody>
            </Table>
          </TableCard>

          <TableCard
            title="Search cells and runs"
            description={`Shortages include a ${data.bufferPercent}% buffer. Targeting is never relaxed.`}
          >
            {data.cells.length ? (
              <Table framed={false}>
                <TableCaption>
                  Search cells, their Apify runs, spend, partial results and failure reasons
                </TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead>Cell</TableHead>
                    <TableHead className="text-right">Need</TableHead>
                    <TableHead className="text-right">Requested</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Runs</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.cells.map((cell) => (
                    <TableRow key={cell.id}>
                      <TableCell className="min-w-64 whitespace-normal">
                        <p className="font-medium text-text">
                          {cell.industry} · {cell.district}
                        </p>
                        <p className="mt-0.5 text-13 text-text-muted">{cell.keywords.join(", ")}</p>
                        {cell.learningFlag ? (
                          <p className="mt-1 inline-flex items-center gap-1 text-13 text-warning-text">
                            <CircleAlert aria-hidden className="size-4" />
                            200 calls with no interested prospect
                          </p>
                        ) : null}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {number.format(cell.targetPlaces)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {number.format(cell.requestedPlaces)}
                      </TableCell>
                      <TableCell className="max-w-56 whitespace-normal">
                        <Status status={cell.status} />
                        {cell.reason ? (
                          <p className="mt-1 text-13 text-text-muted">{cell.reason}</p>
                        ) : null}
                      </TableCell>
                      <TableCell className="min-w-72 whitespace-normal">
                        {cell.runs.length ? (
                          cell.runs.map((run) => <RunRow key={run.id} run={run} />)
                        ) : (
                          <span className="text-13 text-text-muted">No run started</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <div className="p-5 text-sm text-text-muted">
                No search cells were needed or every matching cell is cooling down.
              </div>
            )}
          </TableCard>

          <section
            aria-label="Apify budget"
            className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-surface px-4 py-3"
          >
            <div>
              <h2 className="font-semibold text-text">Monthly Apify budget</h2>
              <p className="mt-0.5 text-13 text-text-muted">Settled spend plus active run holds.</p>
            </div>
            <p className="font-semibold tabular-nums text-text">
              ${data.budget.usedUsd.toFixed(2)} used · ${data.budget.heldUsd.toFixed(2)} held · $
              {data.budget.limitUsd.toFixed(2)} limit
            </p>
          </section>
        </div>
      )}
    </>
  );
}
