"use client";

import { moveSkipReasonLabels, websiteRuleLabels, type MoveSkipReason } from "@leadbase/shared";
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@leadbase/ui";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { toastError } from "@/lib/admin-api";
import {
  sourcingApi,
  useLineMembers,
  type BusinessLine,
  type ChangeLineResult,
} from "@/lib/sourcing-api";

// Change business line (MASTER-PLAN §11.5 step 13, owner decision 5 Dec 2026): a bulk action on
// the prospect list. Keep in the pool, assign to one person, or split round-robin among the
// people ticked. The API skips what cannot move and reports each reason; this shows the summary.

type Mode = "pool" | "one" | "split";

export type OverLimit = { name: string; holds: number; limit: number };

/**
 * Who would end up above their hold limit if `count` prospects are shared among `people` the way
 * the split does it: evenly, fewest untouched first. One person gets them all.
 */
export function overLimit(
  people: { name: string; untouched: number; limit: number }[],
  count: number,
): OverLimit[] {
  if (!people.length) return [];
  const order = [...people].sort((a, b) => a.untouched - b.untouched);
  const base = Math.floor(count / order.length);
  const extra = count % order.length;
  return order
    .map((p, i) => ({
      name: p.name,
      holds: p.untouched + base + (i < extra ? 1 : 0),
      limit: p.limit,
    }))
    .filter((p) => p.holds > p.limit);
}

/** "{name} will hold {x} untouched (limit {limit})": a manager may go above it (§3.18). */
export function OverLimitNote({ over }: { over: OverLimit[] }) {
  return (
    <div role="status" className="rounded-input bg-warning-tint px-3 py-2.5 text-13 text-warning">
      <ul className="flex flex-col gap-0.5">
        {over.map((o) => (
          <li key={o.name}>
            {o.name} will hold {String(o.holds)} untouched (limit {String(o.limit)})
          </li>
        ))}
      </ul>
      <p className="mt-1">This is above the limit. Confirm to go ahead.</p>
    </div>
  );
}

export function ChangeLineDialog({
  open,
  onOpenChange,
  ids,
  lines,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ids: string[];
  lines: BusinessLine[];
  onDone: () => Promise<void>;
}) {
  const [toLineId, setToLineId] = useState("");
  const [mode, setMode] = useState<Mode>("pool");
  const [ownerId, setOwnerId] = useState("");
  // Everyone is ticked until unticked (owner decision, 5 Dec 2026).
  const [unticked, setUnticked] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<ChangeLineResult | null>(null);
  // The choice the manager confirmed going over a limit for; any change asks again.
  const [confirmedFor, setConfirmedFor] = useState("");
  const members = useLineMembers(toLineId || null);
  const list = members.data?.members ?? [];
  const ticked = list.filter((m) => !unticked.has(m.id)).map((m) => m.id);

  function reset(next: boolean) {
    if (!next) {
      setToLineId("");
      setMode("pool");
      setOwnerId("");
      setUnticked(new Set());
      setResult(null);
      setConfirmedFor("");
    }
    onOpenChange(next);
  }

  async function save() {
    if (!toLineId) return;
    setPending(true);
    try {
      const body =
        mode === "one"
          ? { mode, ids, toLineId, ownerId }
          : mode === "split"
            ? { mode, ids, toLineId, memberIds: ticked }
            : { mode, ids, toLineId };
      setResult(await sourcingApi.changeLine(body));
      await onDone();
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  const ready =
    Boolean(toLineId) &&
    (mode === "pool" || (mode === "one" && ownerId) || (mode === "split" && ticked.length > 0));
  const target = lines.find((l) => l.id === toLineId);
  // A manager may go above someone's limit; the dialog says so and asks once more (§3.18).
  const over =
    mode === "one"
      ? overLimit(
          list.filter((m) => m.id === ownerId),
          ids.length,
        )
      : mode === "split"
        ? overLimit(
            list.filter((m) => ticked.includes(m.id)),
            ids.length,
          )
        : [];
  const overKey = `${mode}:${ownerId}:${ticked.join(",")}:${toLineId}`;
  const confirmed = confirmedFor === overKey;

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change business line</DialogTitle>
          <DialogDescription>
            {String(ids.length)} selected. Each moved prospect starts again in the new line: its
            outcome and reasons are cleared and its open tasks are closed. Unanswered calls are
            kept.
          </DialogDescription>
        </DialogHeader>

        {result ? (
          <div role="status" className="flex flex-col gap-2 text-sm">
            <p className="font-medium text-text">
              {String(result.moved)} moved to {target?.name ?? "the new line"}.
            </p>
            {result.assigned.length ? (
              <ul className="list-disc pl-5 text-text-muted">
                {result.assigned.map((a) => (
                  <li key={a.id}>
                    {a.name}: {String(a.count)}
                  </li>
                ))}
              </ul>
            ) : null}
            {Object.keys(result.skipped).length ? (
              <div>
                <p className="text-text">Skipped:</p>
                <ul className="list-disc pl-5 text-text-muted">
                  {Object.entries(result.skipped).map(([k, n]) => (
                    <li key={k}>
                      {moveSkipReasonLabels[k as MoveSkipReason]}: {String(n)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {result.websiteBlocked ? (
              <p className="text-warning">
                {String(result.websiteBlocked)}{" "}
                {result.websiteRule === "with"
                  ? "have no website of their own"
                  : "have their own website"}{" "}
                and won&apos;t be handed out automatically. {target?.name ?? "This line"} hands out
                only prospects {websiteRuleLabels[result.websiteRule].toLowerCase()}.
              </p>
            ) : null}
            <DialogFooter>
              <Button onClick={() => reset(false)}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <label className="flex flex-col gap-1.5 text-sm font-medium text-text">
              Move to
              <Select value={toLineId} onValueChange={setToLineId}>
                <SelectTrigger aria-label="Move to business line">
                  <SelectValue placeholder="Choose a business line" />
                </SelectTrigger>
                <SelectContent>
                  {lines.map((l) => (
                    <SelectItem key={l.id} value={l.id}>
                      {l.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium text-text">Then</legend>
              {(
                [
                  ["pool", "Keep in the pool"],
                  ["one", "Assign to one person"],
                  ["split", "Split among people, round-robin"],
                ] as const
              ).map(([v, label]) => (
                <label key={v} className="flex items-center gap-2 text-13 text-text">
                  <input
                    type="radio"
                    name="change-line-mode"
                    value={v}
                    checked={mode === v}
                    onChange={() => setMode(v)}
                    className="accent-primary"
                  />
                  {label}
                </label>
              ))}
            </fieldset>

            {mode !== "pool" && toLineId ? (
              list.length === 0 ? (
                <p className="text-13 text-text-muted">
                  {members.isPending
                    ? "Loading people…"
                    : "Nobody active and unpaused has this business line."}
                </p>
              ) : mode === "one" ? (
                <Select value={ownerId} onValueChange={setOwnerId}>
                  <SelectTrigger aria-label="Person">
                    <SelectValue placeholder="Choose a person" />
                  </SelectTrigger>
                  <SelectContent>
                    {list.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <fieldset>
                  <legend className="mb-1 text-13 text-text-muted">
                    Split evenly, fewest untouched first. Daily limits are not applied.
                  </legend>
                  <ul className="flex flex-col gap-1.5">
                    {list.map((m) => (
                      <li key={m.id} className="flex items-center gap-2 text-13">
                        <Checkbox
                          id={`cl-${m.id}`}
                          checked={!unticked.has(m.id)}
                          onCheckedChange={(v) => {
                            const next = new Set(unticked);
                            if (v === true) next.delete(m.id);
                            else next.add(m.id);
                            setUnticked(next);
                          }}
                        />
                        <label htmlFor={`cl-${m.id}`} className="text-text">
                          {m.name}
                        </label>
                        {m.onDuty ? <Badge tone="success">On duty</Badge> : null}
                        <span className="ml-auto tabular-nums text-text-muted">
                          {String(m.untouched)} untouched
                        </span>
                      </li>
                    ))}
                  </ul>
                </fieldset>
              )
            ) : null}

            {over.length ? <OverLimitNote over={over} /> : null}

            <DialogFooter>
              <Button variant="ghost" onClick={() => reset(false)}>
                Cancel
              </Button>
              <Button
                disabled={!ready || pending}
                onClick={() => {
                  if (over.length && !confirmed) setConfirmedFor(overKey);
                  else void save();
                }}
              >
                {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
                {over.length && confirmed
                  ? `Move ${String(ids.length)} anyway`
                  : `Move ${String(ids.length)}`}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
