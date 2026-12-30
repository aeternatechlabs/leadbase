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
  human: "Human lead generation",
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
  ["interested", "Interested"],
  ["converted", "Converted"],
] as const;
type Row = Record<(typeof counts)[number][0], number> & {
  lineId: string | null;
  lineName: string;
  operation: keyof typeof operations;
  attempts: number;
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
  const query = useQuery({
    queryKey: ["outreach-report", selection],
    queryFn: () => {
      const params = new URLSearchParams({ from: selection.from, to: selection.to });
      if (selection.usdToInr) params.set("usdToInr", selection.usdToInr);
      return api<Report>(`/api/unified/outreach?${params}`);
    },
  });
  const report = query.data;
  const lines = new Map(report?.lines.map((line) => [line.id, line]));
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
      {query.isPending ? (
        <ListSkeleton label="Loading outreach report" />
      ) : query.isError ? (
        <ListError error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <div className="flex flex-col gap-6">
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
                {query.data.rows.map((r) => (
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
          <section aria-labelledby="outreach-learning" className="grid gap-3">
            <h2 id="outreach-learning" className="text-lg font-semibold">
              Industry and district outcomes
            </h2>
            {query.data.cellHistory.length ? (
              <ul className="list-inside list-disc text-13 text-text-muted">
                {query.data.cellHistory.map((cell) => (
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
                        "Interested rate",
                        "Converted rate",
                      ].map((label) => (
                        <TableHead key={label} scope="col">
                          {label}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {query.data.breakdown.map((r) => {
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
          </section>
        </div>
      )}
    </>
  );
}
