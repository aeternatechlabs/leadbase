"use client";

import { languageLabels, type Language } from "@leadbase/shared";
import {
  Badge,
  Button,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, Clock, FileText, Loader2, RefreshCw, Send } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { InlineAlert } from "@/components/inline-alert";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { formatDateTime } from "@/lib/format";
import { useTemplates, waApi, waKeys, type Template } from "@/lib/whatsapp-api";

/** Meta's statuses, with text and an icon so colour is never the only signal (§9). */
function StatusBadge({ status }: { status: string }) {
  if (status === "APPROVED")
    return (
      <Badge tone="success">
        <CircleCheck aria-hidden />
        Approved
      </Badge>
    );
  if (status === "PENDING" || status === "IN_APPEAL")
    return (
      <Badge tone="warning">
        <Clock aria-hidden />
        With Meta
      </Badge>
    );
  if (status === "DRAFT") return <Badge tone="neutral">Not submitted</Badge>;
  return (
    <Badge tone="danger">
      <CircleAlert aria-hidden />
      {status.charAt(0) + status.slice(1).toLowerCase()}
    </Badge>
  );
}

export function TemplatesView() {
  const qc = useQueryClient();
  const { data, isPending, isError, error, refetch } = useTemplates();
  const [busy, setBusy] = useState<string | null>(null);
  const rows = data?.templates ?? [];
  const drafts = rows.filter((t) => t.status === "DRAFT" || t.status === "REJECTED");

  async function submit(t: Template) {
    setBusy(t.id);
    try {
      await waApi.submitTemplate(t.id);
      await qc.invalidateQueries({ queryKey: waKeys.templates });
      toast.success(`${t.name} (${t.language}) sent to Meta for review`);
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(null);
    }
  }
  async function submitAll() {
    setBusy("all");
    let ok = 0;
    for (const t of drafts) {
      try {
        await waApi.submitTemplate(t.id);
        ok++;
      } catch (err) {
        toastError(err);
      }
    }
    await qc.invalidateQueries({ queryKey: waKeys.templates });
    toast.success(`${ok} of ${drafts.length} sent to Meta`);
    setBusy(null);
  }
  async function sync() {
    setBusy("sync");
    try {
      const r = await waApi.syncTemplates();
      await qc.invalidateQueries({ queryKey: waKeys.templates });
      toast.success(`Updated ${r.updated} from Meta`);
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Templates"
        description="WhatsApp only allows approved templates outside the 24-hour window. Meta reviews each one, usually within 24 hours."
        actions={
          <>
            <Button variant="secondary" onClick={() => void sync()} disabled={busy !== null}>
              {busy === "sync" ? (
                <Loader2 aria-hidden className="animate-spin" />
              ) : (
                <RefreshCw aria-hidden />
              )}
              Check status
            </Button>
            {drafts.length ? (
              <Button onClick={() => void submitAll()} disabled={busy !== null}>
                {busy === "all" ? (
                  <Loader2 aria-hidden className="animate-spin" />
                ) : (
                  <Send aria-hidden />
                )}
                Submit {drafts.length} to Meta
              </Button>
            ) : null}
          </>
        }
      />
      <InlineAlert tone="info" className="mb-4">
        These are the templates approved on 29 Nov 2026 in English, Hindi, Kannada, Tamil and
        Telugu. Status also updates on its own when Meta decides.
      </InlineAlert>
      {isPending ? (
        <ListSkeleton label="Loading templates" />
      ) : isError ? (
        <ListError error={error} onRetry={() => void refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No templates"
          description="Run the seed command to load the approved templates."
        />
      ) : (
        <div className="overflow-x-auto rounded-card border border-border bg-surface">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Template</TableHead>
                <TableHead>Language</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Text</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((t) => (
                <TableRow key={t.id}>
                  <TableCell className="font-mono text-13">{t.name}</TableCell>
                  <TableCell>{languageLabels[t.language as Language] ?? t.language}</TableCell>
                  <TableCell className="text-13">{t.category.toLowerCase()}</TableCell>
                  <TableCell className="min-w-40 whitespace-normal">
                    <StatusBadge status={t.status} />
                    {t.rejectedReason ? (
                      <p className="mt-1 text-xs text-danger">{t.rejectedReason}</p>
                    ) : null}
                    {t.syncedAt ? (
                      <p className="mt-1 text-xs text-text-muted">
                        Checked {formatDateTime(t.syncedAt)}
                      </p>
                    ) : null}
                  </TableCell>
                  <TableCell className="min-w-72 max-w-md whitespace-normal text-13 text-text-muted">
                    <p className="line-clamp-3">{t.body}</p>
                  </TableCell>
                  <TableCell>
                    {t.status === "DRAFT" || t.status === "REJECTED" ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void submit(t)}
                        disabled={busy !== null}
                        aria-label={`Submit ${t.name} in ${languageLabels[t.language as Language] ?? t.language}`}
                      >
                        {busy === t.id ? <Loader2 aria-hidden className="animate-spin" /> : null}
                        Submit
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </>
  );
}
