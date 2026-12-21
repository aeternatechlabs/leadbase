"use client";

import {
  Badge,
  Button,
  SettingsCard,
  Table,
  TableCard,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { FileUp, Loader2 } from "lucide-react";
import Link from "next/link";
import { useState, type ChangeEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { ConsentSourceFields } from "@/components/crm";
import { FileDrop } from "@/components/file-drop";
import { InlineAlert } from "@/components/inline-alert";
import { toastError } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import { crmApi, type ConsentSource, type ImportResult } from "@/lib/crm-api";

const MAX_BYTES = 900_000;

/**
 * CSV import with a required consent source (MASTER-PLAN §10). Step 1 previews every row with the
 * reason it would be rejected; step 2 imports the rows that passed. Nothing is written until then.
 */
export function ImportView() {
  const qc = useQueryClient();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [consent, setConsent] = useState<ConsentSource>({ channels: [], evidence: "" });
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [done, setDone] = useState<ImportResult | null>(null);
  const [error, setError] = useState<{ file?: string; evidence?: string }>({});
  const [pending, setPending] = useState(false);

  async function onFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    setPreview(null);
    setDone(null);
    if (!f) return setFile(null);
    if (f.size > MAX_BYTES) {
      setError({ file: "The file is too large. Split it into parts of 2,000 rows." });
      return setFile(null);
    }
    setError({});
    setFile({ name: f.name, text: await f.text() });
  }

  async function run(dryRun: boolean) {
    const next: typeof error = {};
    if (!file) next.file = "Choose a CSV file.";
    if (consent.evidence.trim().length < 10)
      next.evidence = "Say how and when the people in this file agreed, in at least 10 characters.";
    setError(next);
    if (Object.keys(next).length || !file) return;
    setPending(true);
    try {
      const res = await crmApi.runImport({
        fileName: file.name,
        csv: file.text,
        consent: { channels: consent.channels, evidence: consent.evidence.trim() },
        dryRun,
      });
      if (dryRun) {
        setPreview(res);
      } else {
        setDone(res);
        setPreview(null);
        await qc.invalidateQueries({ queryKey: ["leads"] });
        await qc.invalidateQueries({ queryKey: ["contacts"] });
        toast.success(`Imported ${res.summary.leadsCreated ?? 0} leads`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.details?.csv) setError({ file: err.details.csv[0] });
      else toastError(err);
    } finally {
      setPending(false);
    }
  }

  const result = done ?? preview;

  return (
    <>
      <PageHeader
        title="Import leads"
        description="Upload a CSV with a Name column and a Phone or Email column. Optional: Company, Services."
      />
      <div className="flex max-w-3xl flex-col gap-5">
        <SettingsCard
          title="Upload a file"
          description="Nothing is saved until you check the file and import the rows that passed."
        >
          <div className="flex flex-col gap-4 p-5">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="import-file" className="text-13 font-medium text-text">
                CSV file
              </label>
              <FileDrop
                id="import-file"
                accept=".csv,text/csv"
                onChange={(e) => void onFile(e)}
                fileName={file?.name}
                hint="CSV, up to 2,000 rows"
                invalid={Boolean(error.file)}
                describedBy={error.file ? "import-file-error" : "import-file-hint"}
              />
              {error.file ? (
                <p id="import-file-error" role="alert" className="text-13 text-danger">
                  {error.file}
                </p>
              ) : (
                <p id="import-file-hint" className="text-13 text-text-muted">
                  Up to 2,000 rows. Indian numbers can skip +91. Rows that match an existing phone
                  or email get a new lead on that contact.
                </p>
              )}
            </div>
            <ConsentSourceFields
              idPrefix="import-consent"
              value={consent}
              onChange={setConsent}
              error={error.evidence}
            />
            <InlineAlert tone="info">
              Don&apos;t import scraped or purchased lists here. They have no consent and can&apos;t
              be called or messaged.
            </InlineAlert>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-4">
              <Button variant="secondary" onClick={() => void run(true)} disabled={pending}>
                {pending && !preview ? (
                  <Loader2 aria-hidden className="animate-spin" />
                ) : (
                  <FileUp aria-hidden />
                )}
                Check the file
              </Button>
              {preview && preview.summary.new + preview.summary.existing > 0 ? (
                <Button onClick={() => void run(false)} disabled={pending}>
                  {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
                  Import {preview.summary.new + preview.summary.existing} rows
                </Button>
              ) : null}
            </div>
          </div>
        </SettingsCard>

        {result ? (
          <TableCard
            title={done ? "Import finished" : "Check results"}
            description={
              <span role="status">
                {result.summary.rows} rows: {result.summary.new} new, {result.summary.existing}{" "}
                match existing contacts, {result.summary.rejected} rejected.
                {done ? ` ${done.summary.leadsCreated ?? 0} leads created.` : ""}
              </span>
            }
            actions={
              done ? (
                <Button variant="secondary" size="sm" asChild>
                  <Link href="/leads/?source=import">See imported leads</Link>
                </Button>
              ) : null
            }
          >
            <Table framed={false}>
              <TableCaption>Rows in the file</TableCaption>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-16">Row</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Result</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {result.results.slice(0, 500).map((r) => (
                  <TableRow key={r.row}>
                    <TableCell className="tabular-nums">{r.row}</TableCell>
                    <TableCell>{r.name || "—"}</TableCell>
                    <TableCell>
                      {r.status === "rejected" ? (
                        <Badge tone="danger">Rejected: {r.reason}</Badge>
                      ) : r.status === "existing" ? (
                        <Badge tone="info">Matches an existing contact</Badge>
                      ) : (
                        <Badge tone="success">New</Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableCard>
        ) : null}
      </div>
    </>
  );
}
