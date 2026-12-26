"use client";

import { languageLabels, type Language } from "@leadbase/shared";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Input,
  controlClass,
  Table,
  TableBody,
  TableCard,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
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
import { useMediaQuery } from "@/lib/use-media";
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
  // The preview dialog shows the whole stored message, including its {{n}} placeholders.
  const [preview, setPreview] = useState<Template | null>(null);
  const wideList = useMediaQuery("(min-width: 640px)");
  const rows = data?.templates ?? [];
  const drafts = rows.filter((t) => t.status === "DRAFT" || t.status === "REJECTED");
  // Filters work on the loaded list; nothing new is requested from the server.
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [language, setLanguage] = useState("all");
  const [category, setCategory] = useState("all");
  const categories = [...new Set(rows.map((t) => t.category.toLowerCase()))].sort();
  const languages = [...new Set(rows.map((t) => t.language))].sort();
  const term = q.trim().toLowerCase();
  const filtered = rows.filter((t) => {
    if (status === "approved" && t.status !== "APPROVED") return false;
    if (status === "pending" && t.status !== "PENDING" && t.status !== "IN_APPEAL") return false;
    if (status === "draft" && t.status !== "DRAFT") return false;
    if (status === "rejected" && t.status !== "REJECTED") return false;
    if (language !== "all" && t.language !== language) return false;
    if (category !== "all" && t.category.toLowerCase() !== category) return false;
    if (term && !t.name.toLowerCase().includes(term) && !t.body.toLowerCase().includes(term))
      return false;
    return true;
  });
  const isFiltered = status !== "all" || language !== "all" || category !== "all" || term !== "";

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
        <>
          <div
            role="search"
            aria-label="Filter templates"
            className="mb-4 grid grid-cols-1 gap-3 rounded-card border border-border bg-surface p-4 shadow-xs sm:grid-cols-2 xl:grid-cols-4"
          >
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="tpl-q" className="text-13 font-medium text-text">
                Search
              </label>
              <Input
                id="tpl-q"
                type="search"
                placeholder="Name or message text…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="tpl-status" className="text-13 font-medium text-text">
                Status
              </label>
              <select
                id="tpl-status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className={controlClass}
              >
                <option value="all">All statuses</option>
                <option value="approved">Approved</option>
                <option value="pending">With Meta</option>
                <option value="draft">Not submitted</option>
                <option value="rejected">Rejected</option>
              </select>
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="tpl-language" className="text-13 font-medium text-text">
                Language
              </label>
              <select
                id="tpl-language"
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className={controlClass}
              >
                <option value="all">All languages</option>
                {languages.map((l) => (
                  <option key={l} value={l}>
                    {languageLabels[l as Language] ?? l}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <label htmlFor="tpl-category" className="text-13 font-medium text-text">
                Category
              </label>
              <select
                id="tpl-category"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className={controlClass}
              >
                <option value="all">All categories</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-between gap-3 sm:col-span-2 xl:col-span-4">
              <p role="status" className="text-13 text-text-muted">
                Showing {filtered.length} of {rows.length} templates
              </p>
              {isFiltered ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setQ("");
                    setStatus("all");
                    setLanguage("all");
                    setCategory("all");
                  }}
                >
                  Clear filters
                </Button>
              ) : null}
            </div>
          </div>
          {filtered.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="No templates match these filters"
              description="Try another search or clear the filters."
            />
          ) : (
            <TableCard
              title="Templates"
              description={`${filtered.length} of ${rows.length} templates in English, Hindi, Kannada, Tamil and Telugu`}
            >
              {wideList ? (
                <Table framed={false}>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Template</TableHead>
                      <TableHead>Language</TableHead>
                      <TableHead>Category</TableHead>
                      <TableHead>Purpose</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Text</TableHead>
                      <TableHead>
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filtered.map((t) => (
                      <TableRow key={t.id}>
                        <TableCell className="font-mono text-13">{t.name}</TableCell>
                        <TableCell>
                          {languageLabels[t.language as Language] ?? t.language}
                        </TableCell>
                        <TableCell className="text-13">{t.category.toLowerCase()}</TableCell>
                        <TableCell className="text-13 capitalize">{t.purpose}</TableCell>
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
                        <TableCell className="min-w-48 max-w-md whitespace-normal text-13 text-text-muted">
                          <p className="line-clamp-2 break-words">{t.body}</p>
                          <button
                            type="button"
                            onClick={() => setPreview(t)}
                            className="mt-1 inline-flex min-h-8 items-center text-13 font-medium text-primary hover:underline"
                            aria-label={`Preview ${t.name} in ${languageLabels[t.language as Language] ?? t.language}`}
                          >
                            Preview
                          </button>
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
                              {busy === t.id ? (
                                <Loader2 aria-hidden className="animate-spin" />
                              ) : null}
                              Submit
                            </Button>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <ul aria-label="Templates" className="divide-y divide-border">
                  {filtered.map((t) => (
                    <li key={t.id} className="px-4 py-3">
                      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                        <span className="break-all font-mono text-13 font-semibold text-text">
                          {t.name}
                        </span>
                        <StatusBadge status={t.status} />
                      </div>
                      <p className="mt-1 text-13 text-text-muted">
                        {languageLabels[t.language as Language] ?? t.language} ·{" "}
                        {t.category.toLowerCase()}
                        {t.syncedAt ? ` · Checked ${formatDateTime(t.syncedAt)}` : ""}
                      </p>
                      {t.rejectedReason ? (
                        <p className="mt-1 text-13 text-danger">{t.rejectedReason}</p>
                      ) : null}
                      <p className="mt-2 line-clamp-2 break-words text-13 text-text">{t.body}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setPreview(t)}
                          aria-label={`Preview ${t.name} in ${languageLabels[t.language as Language] ?? t.language}`}
                        >
                          Preview
                        </Button>
                        {t.status === "DRAFT" || t.status === "REJECTED" ? (
                          <Button
                            size="sm"
                            onClick={() => void submit(t)}
                            disabled={busy !== null}
                            aria-label={`Submit ${t.name} in ${languageLabels[t.language as Language] ?? t.language}`}
                          >
                            {busy === t.id ? (
                              <Loader2 aria-hidden className="animate-spin" />
                            ) : null}
                            Submit
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </TableCard>
          )}
        </>
      )}
      <Dialog open={preview !== null} onOpenChange={(o) => !o && setPreview(null)}>
        <DialogContent className="max-w-[560px]">
          <DialogHeader>
            <DialogTitle className="break-all">{preview?.name}</DialogTitle>
            <DialogDescription>
              {preview
                ? `${languageLabels[preview.language as Language] ?? preview.language} · ${preview.category.toLowerCase()} · the message exactly as stored, with its placeholders`
                : ""}
            </DialogDescription>
          </DialogHeader>
          {preview ? (
            <div className="min-w-0">
              <StatusBadge status={preview.status} />
              {preview.rejectedReason ? (
                <p className="mt-2 text-13 text-danger">{preview.rejectedReason}</p>
              ) : null}
              <p
                className={cn(
                  "mt-3 whitespace-pre-wrap break-words rounded-card border border-border bg-subtle p-4 text-base leading-6 text-text",
                )}
              >
                {preview.body}
              </p>
              <p className="mt-2 text-13 text-text-muted">
                Numbers in double braces are filled in when the message is sent. Only approved
                templates can be sent outside the 24-hour window.
              </p>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="secondary" onClick={() => setPreview(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
