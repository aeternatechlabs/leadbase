"use client";

import { addDays, istDate } from "@leadbase/shared";
import {
  Button,
  Field,
  Input,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@leadbase/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { api } from "@/lib/api";

const operations = {
  human: "Human prospect calls",
  ai: "AI calls",
  email: "Cold email",
  whatsapp: "WhatsApp",
};
const counts = [
  ["connected", "Connected"],
  ["promotionalOrdinary", "Promotional on ordinary"],
  ["untouched", "Untouched"],
  ["previouslyAttempted", "Previously attempted"],
  ["retries", "Retry"],
  ["followUps", "Follow-up"],
  ["completed", "Closed or converted"],
  ["newlyQualified", "Newly qualified"],
  ["converted", "Converted"],
] as const;
type Row = Record<(typeof counts)[number][0], number> & {
  lineId: string | null;
  lineName: string;
  operation: keyof typeof operations;
  attempts: number;
  newInboundLeads: number;
  interested: number;
  emailSent?: number;
  emailBounced?: number;
  emailUnconfirmed?: number;
  sourcingUsd: number;
  channelUsd: number;
  channelInr: number;
  costPerInterestedUsd: number | null;
  costPerInterestedInr: number | null;
};
type Report = {
  rows: Row[];
  usdToInr: number | null;
  breakdown: {
    operation: keyof typeof operations;
    businessLineId: string;
    industryId: string | null;
    district: string | null;
    _count: { _all: number; qualifiedAt: number; convertedLeadId: number };
  }[];
  cellHistory: {
    operation: keyof typeof operations;
    businessLineId: string;
    industryId: string;
    district: string;
    stateCode: string;
    calls: number;
  }[];
  lines: { id: string; name: string; industries: { id: string; name: string }[] }[];
};
const usd = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "USD",
  currencyDisplay: "narrowSymbol",
});
const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
const number = new Intl.NumberFormat("en-IN");
const percent = new Intl.NumberFormat("en-IN", { style: "percent", maximumFractionDigits: 1 });

export function OutreachView() {
  const [filters, setFilters] = useState(() => {
    const today = istDate(new Date());
    return { from: addDays(today, -29), to: today, usdToInr: "" };
  });
  const [selection, setSelection] = useState(filters);
  const [channel, setChannel] = useState<keyof typeof operations | "all">("all");
  const [line, setLine] = useState("");
  const query = useQuery({
    queryKey: ["outreach-report", selection],
    refetchInterval: 60_000,
    queryFn: () => {
      const params = new URLSearchParams({ from: selection.from, to: selection.to });
      if (selection.usdToInr) params.set("usdToInr", selection.usdToInr);
      return api<Report>(`/api/unified/outreach?${params}`);
    },
  });
  const report = query.data;
  const lines = new Map(report?.lines.map((line) => [line.id, line]));
  const rows =
    report?.rows.filter(
      (row) => (channel === "all" || row.operation === channel) && (!line || row.lineId === line),
    ) ?? [];
  return (
    <>
      <PageHeader
        title="Outreach report"
        description="Activity, outcomes and costs by operation and business line."
      />
      <form
        className="mb-5 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setSelection(filters);
        }}
      >
        <Field id="outreach-from" label="From (IST)">
          <Input
            id="outreach-from"
            type="date"
            required
            value={filters.from}
            onChange={(e) => setFilters({ ...filters, from: e.target.value })}
          />
        </Field>
        <Field id="outreach-to" label="To (IST)">
          <Input
            id="outreach-to"
            type="date"
            required
            min={filters.from}
            value={filters.to}
            onChange={(e) => setFilters({ ...filters, to: e.target.value })}
          />
        </Field>
        <Field id="outreach-exchange" label="INR per USD" optional>
          <Input
            id="outreach-exchange"
            type="number"
            min="0.01"
            max="1000"
            step="0.01"
            value={filters.usdToInr}
            onChange={(e) => setFilters({ ...filters, usdToInr: e.target.value })}
          />
        </Field>
        <Button type="submit">Apply</Button>
      </form>
      <div className="mb-5 flex flex-wrap gap-3">
        <label className="flex items-center gap-2 text-sm">
          Channel
          <select
            value={channel}
            onChange={(event) => setChannel(event.target.value as typeof channel)}
            className="rounded-input border border-border bg-surface px-2 py-1"
          >
            <option value="all">All channels</option>
            {Object.entries(operations).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          Business line
          <select
            value={line}
            onChange={(event) => setLine(event.target.value)}
            className="rounded-input border border-border bg-surface px-2 py-1"
          >
            <option value="">All business lines</option>
            {report?.lines.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {query.isPending ? (
        <ListSkeleton label="Loading outreach report" />
      ) : query.isError ? (
        <ListError error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <div className="flex flex-col gap-6">
          <div className="max-w-full overflow-auto">
            <Table>
              <TableCaption>Outreach activity for the selected dates in IST</TableCaption>
              <TableHeader>
                <TableRow>
                  {[
                    "Business line",
                    "Channel",
                    "Activity",
                    "Interested prospects",
                    "Prospects converted",
                  ].map((label) => (
                    <TableHead key={label} scope="col">
                      {label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={(r.lineId ?? "none") + ":" + r.operation}>
                    <TableHead scope="row">{r.lineName}</TableHead>
                    <TableCell>{operations[r.operation]}</TableCell>
                    <TableCell>
                      {r.operation === "whatsapp" ? (
                        <>{number.format(r.newInboundLeads)} new inbound CRM leads</>
                      ) : r.operation === "email" ? (
                        <>
                          {number.format(r.attempts)} attempts / {number.format(r.emailSent ?? 0)}{" "}
                          sent / {number.format(r.emailBounced ?? 0)} bounced /{" "}
                          {number.format(r.emailUnconfirmed ?? 0)} unconfirmed
                        </>
                      ) : (
                        <>
                          {number.format(r.attempts)} outbound calls / {number.format(r.connected)}{" "}
                          connected
                        </>
                      )}
                    </TableCell>
                    <TableCell>
                      {r.operation === "whatsapp" ? "N/A" : number.format(r.interested)}
                    </TableCell>
                    <TableCell>
                      {r.operation === "whatsapp" ? "N/A" : number.format(r.converted)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {!rows.length ? (
              <p className="text-sm text-text-muted">No results for these filters.</p>
            ) : null}
          </div>
          <details className="rounded-card border border-border bg-surface p-4">
            <summary className="cursor-pointer font-medium">Costs and prospect breakdown</summary>
            <div className="max-w-full overflow-auto">
              <Table>
                <TableCaption>
                  Outreach by operation and line. Current inventory counts cover prospects active in
                  the selected dates.
                </TableCaption>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">Business line</TableHead>
                    <TableHead scope="col">Operation</TableHead>
                    <TableHead scope="col">Activity</TableHead>
                    {counts.map(([key, label]) => (
                      <TableHead scope="col" key={key} className="text-right">
                        {label}
                      </TableHead>
                    ))}
                    <TableHead scope="col" className="text-right">
                      Sourcing spend
                    </TableHead>
                    <TableHead scope="col" className="text-right">
                      Channel cost
                    </TableHead>
                    <TableHead scope="col" className="text-right">
                      Cost per interested
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={`${r.lineId ?? "none"}:${r.operation}`}>
                      <TableHead scope="row">{r.lineName}</TableHead>
                      <TableCell>{operations[r.operation]}</TableCell>
                      <TableCell className="tabular-nums">
                        {r.operation === "email" &&
                        r.emailSent !== undefined &&
                        r.emailBounced !== undefined ? (
                          <div className="flex flex-wrap gap-x-3 gap-y-1">
                            <span>{number.format(r.attempts)} attempted</span>
                            <span className="font-medium">{number.format(r.emailSent)} sent</span>
                            <span>{number.format(r.emailBounced)} bounced</span>
                            {!!r.emailUnconfirmed && (
                              <span>{number.format(r.emailUnconfirmed)} unconfirmed</span>
                            )}
                          </div>
                        ) : (
                          <>{number.format(r.attempts)} attempts</>
                        )}
                      </TableCell>
                      {counts.map(([key]) => (
                        <TableCell key={key} className="text-right tabular-nums">
                          {number.format(r[key])}
                        </TableCell>
                      ))}
                      <TableCell className="text-right tabular-nums">
                        {usd.format(r.sourcingUsd)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {[
                          r.channelUsd ? usd.format(r.channelUsd) : null,
                          r.channelInr ? inr.format(r.channelInr) : null,
                        ]
                          .filter(Boolean)
                          .join(" + ") || "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {r.interested === 0
                          ? "—"
                          : query.data.usdToInr && r.costPerInterestedInr !== null
                            ? inr.format(r.costPerInterestedInr)
                            : [
                                r.costPerInterestedUsd ? usd.format(r.costPerInterestedUsd) : null,
                                r.channelInr ? inr.format(r.channelInr / r.interested) : null,
                              ]
                                .filter(Boolean)
                                .join(" + ") || usd.format(0)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </details>
          <details className="rounded-card border border-border bg-surface p-4">
            <summary className="cursor-pointer font-medium">Industry and district outcomes</summary>
            {query.data.cellHistory.length ? (
              <ul className="list-inside list-disc text-13 text-text-muted">
                {query.data.cellHistory
                  .filter(
                    (cell) =>
                      (channel === "all" || cell.operation === channel) &&
                      (!line || cell.businessLineId === line),
                  )
                  .map((cell) => (
                    <li
                      key={`${cell.operation}:${cell.businessLineId}:${cell.industryId}:${cell.stateCode}:${cell.district}`}
                    >
                      {lines.get(cell.businessLineId)?.name} ·{" "}
                      {lines
                        .get(cell.businessLineId)
                        ?.industries.find((industry) => industry.id === cell.industryId)?.name ??
                        "Industry"}{" "}
                      · {cell.district}: {number.format(cell.calls)} calls and no interested
                      prospects.
                    </li>
                  ))}
              </ul>
            ) : null}
            {query.data.breakdown.length ? (
              <div className="max-w-full overflow-auto">
                <Table>
                  <TableCaption>
                    Outcomes as a share of prospects active in the chosen dates.
                  </TableCaption>
                  <TableHeader>
                    <TableRow>
                      {[
                        "Business line",
                        "Operation",
                        "Industry",
                        "District",
                        "Prospects",
                        "New qualification rate",
                        "Converted rate",
                      ].map((label) => (
                        <TableHead key={label} scope="col">
                          {label}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {query.data.breakdown
                      .filter(
                        (r) =>
                          (channel === "all" || r.operation === channel) &&
                          (!line || r.businessLineId === line),
                      )
                      .map((r) => {
                        const line = lines.get(r.businessLineId);
                        return (
                          <TableRow
                            key={`${r.businessLineId}:${r.operation}:${r.industryId ?? ""}:${r.district ?? ""}`}
                          >
                            <TableHead scope="row">{line?.name ?? "Unattributed"}</TableHead>
                            <TableCell>{operations[r.operation]}</TableCell>
                            <TableCell>
                              {line?.industries.find((i) => i.id === r.industryId)?.name ??
                                "Unspecified"}
                            </TableCell>
                            <TableCell>{r.district ?? "Unspecified"}</TableCell>
                            <TableCell>{number.format(r._count._all)}</TableCell>
                            <TableCell>
                              {percent.format(r._count.qualifiedAt / r._count._all)}
                            </TableCell>
                            <TableCell>
                              {percent.format(r._count.convertedLeadId / r._count._all)}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                  </TableBody>
                </Table>
              </div>
            ) : (
              <p className="text-13 text-text-muted">No prospect activity for these dates.</p>
            )}
          </details>
        </div>
      )}
    </>
  );
}
