"use client";

import { can, handoffReasonLabels, languageLabels, type Language } from "@leadbase/shared";
import {
  Badge,
  Button,
  Dialog,
  DialogTitle,
  DialogTrigger,
  Field,
  SheetContent,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Bot, CircleCheck, Hand, Loader2, Plus, Radio, Send } from "lucide-react";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { InlineAlert } from "@/components/inline-alert";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";
import {
  useKnowledge,
  useKnowledgeVersion,
  waApi,
  waKeys,
  type KnowledgeVersion,
  type TestResult,
} from "@/lib/whatsapp-api";

const statusLook: Record<
  KnowledgeVersion["status"],
  { label: string; tone: "success" | "warning" | "info" | "neutral" }
> = {
  live: { label: "Live", tone: "success" },
  approved: { label: "Approved", tone: "info" },
  draft: { label: "Draft", tone: "warning" },
  retired: { label: "Retired", tone: "neutral" },
};

function Editor({
  version,
  onSaved,
}: {
  version: KnowledgeVersion & { content: string };
  onSaved: () => void;
}) {
  const [content, setContent] = useState(version.content);
  const [note, setNote] = useState(version.note ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  // The editor starts at a comfortable height; Expand makes room for long edits without a
  // separate inner scroll. The text and caret stay as they are when it opens or closes.
  const [expanded, setExpanded] = useState(false);
  const editable = version.status === "draft";

  async function save(e: FormEvent) {
    e.preventDefault();
    setPending(true);
    try {
      await waApi.updateKnowledge(version.id, content, note || undefined);
      setError(undefined);
      toast.success("Draft saved");
      onSaved();
    } catch (err) {
      if (err instanceof ApiError && err.code === "validation_failed") setError(err.message);
      else toastError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      onSubmit={(e) => void save(e)}
      className="flex flex-col gap-4 rounded-card border border-border bg-surface p-5 shadow-xs"
    >
      {error ? <InlineAlert>{error}</InlineAlert> : null}
      {!editable ? (
        <InlineAlert tone="info">
          {version.status === "live"
            ? "Create a draft to edit this version."
            : "Only drafts can be edited."}
        </InlineAlert>
      ) : null}
      <Field
        id="kb-content"
        label={`Version ${version.version} content`}
        hint="Facts only. The AI's rules (disclosure, prices, handoff) are fixed in code."
      >
        <textarea
          id="kb-content"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          readOnly={!editable}
          rows={22}
          data-expanded={expanded}
          maxLength={60_000}
          aria-describedby="kb-content-hint"
          className="w-full rounded-input border border-border-control bg-surface px-3 py-2 font-mono text-13 text-text read-only:bg-subtle min-h-48 h-[28rem] data-[expanded=true]:h-[54rem] motion-safe:transition-[height] motion-safe:duration-250"
        />
      </Field>
      <div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          aria-expanded={expanded}
          aria-controls="kb-content"
          onClick={() => setExpanded((e) => !e)}
        >
          {expanded ? "Collapse editor" : "Expand editor"}
        </Button>
      </div>
      {editable ? (
        <>
          <Field id="kb-note" label="What changed">
            <input
              id="kb-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={300}
              className="h-9 w-full rounded-input border border-border-control bg-surface px-3 text-sm text-text"
            />
          </Field>
          <div className="flex justify-end border-t border-border pt-4">
            <Button type="submit" disabled={pending}>
              {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
              Save draft
            </Button>
          </div>
        </>
      ) : null}
    </form>
  );
}

function TestConsole({
  versionId,
  versionLabel,
}: {
  versionId: string | undefined;
  versionLabel: string;
}) {
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);

  async function run(e: FormEvent) {
    e.preventDefault();
    if (!message.trim()) return;
    setPending(true);
    try {
      setResult(await waApi.testKnowledge(message.trim(), versionId));
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-label="Test console" className="flex min-w-0 flex-col gap-4">
      <p className="text-13 text-text-muted">
        Ask what a customer might ask. The AI answers from {versionLabel}; nothing is sent to
        anyone.
      </p>
      <form onSubmit={(e) => void run(e)} className="flex flex-col gap-2">
        <label htmlFor="test-message" className="sr-only">
          Customer message
        </label>
        <textarea
          id="test-message"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={3}
          maxLength={2000}
          placeholder="ನಮಗೆ ಒಂದು ಮೊಬೈಲ್ ಆ್ಯಪ್ ಬೇಕು. ನೀವು ಮಾಡುತ್ತೀರಾ?"
          className="w-full rounded-input border border-border-control bg-surface px-3 py-2 text-sm text-text"
        />
        <div>
          <Button type="submit" disabled={pending || !message.trim()}>
            {pending ? <Loader2 aria-hidden className="animate-spin" /> : <Send aria-hidden />}
            Ask the AI
          </Button>
        </div>
      </form>
      {result ? (
        <div className="flex flex-col gap-2" aria-live="polite">
          <div className="rounded-card bg-info-tint p-3 text-sm text-text">
            <p className="mb-1 flex items-center gap-1 text-xs font-medium text-text-muted">
              <Bot aria-hidden className="size-3.5" />
              AI reply
            </p>
            <p className="whitespace-pre-wrap">{result.reply.reply}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {result.decision.handoff ? (
              <Badge tone="warning">
                <Hand aria-hidden />
                Would hand off: {handoffReasonLabels[result.decision.reason]}
              </Badge>
            ) : (
              <Badge tone="success">
                <CircleCheck aria-hidden />
                Would send
              </Badge>
            )}
            <Badge>
              {languageLabels[result.reply.language as Language] ?? result.reply.language}
            </Badge>
            <Badge>Intent: {result.reply.intent}</Badge>
            <Badge>Confidence {Math.round(result.reply.confidence * 100)}%</Badge>
            <Badge>
              {result.usage.inputTokens + result.usage.outputTokens} tokens · $
              {(result.costMicroUsd / 1_000_000).toFixed(4)} · {result.latencyMs} ms
            </Badge>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export function KnowledgeView() {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const canApprove = can(me?.permissions ?? {}, "knowledge.approve");
  const list = useKnowledge();
  const versions = list.data?.versions ?? [];
  const live = versions.find((v) => v.status === "live");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const currentId = selectedId ?? live?.id ?? versions[0]?.id ?? null;
  const current = useKnowledgeVersion(currentId);
  const [busy, setBusy] = useState(false);

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: waKeys.knowledge });
  };

  async function newDraft() {
    const base = current.data?.version.content;
    if (!base) return;
    setBusy(true);
    try {
      const { version } = await waApi.createKnowledge(
        base,
        `Copy of version ${current.data?.version.version ?? ""}`,
      );
      await refresh();
      setSelectedId(version.id);
      toast.success(`Draft version ${version.version} created`);
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  }
  async function step(kind: "approve" | "publish") {
    if (!currentId) return;
    setBusy(true);
    try {
      if (kind === "approve") await waApi.approveKnowledge(currentId);
      else await waApi.publishKnowledge(currentId);
      await refresh();
      toast.success(kind === "approve" ? "Approved" : "Now live: the AI answers from this version");
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  }

  if (list.isPending) return <ListSkeleton label="Loading the knowledge base" />;
  if (list.isError) return <ListError error={list.error} onRetry={() => void list.refetch()} />;

  const v = current.data?.version;
  return (
    <>
      <PageHeader
        title="Knowledge base"
        description="What the WhatsApp AI may say about the company. Edits are drafts until approved and made live."
      />
      <div className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-card border border-border bg-surface p-4">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <Select value={currentId ?? ""} onValueChange={setSelectedId}>
              <SelectTrigger id="kb-version" aria-label="Version" className="w-40">
                <SelectValue placeholder="Choose a version" />
              </SelectTrigger>
              <SelectContent>
                {versions.map((x) => (
                  <SelectItem key={x.id} value={x.id} textValue={`Version ${x.version}`}>
                    Version {x.version}
                    <span className="sr-only">, {statusLook[x.status].label}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {v ? (
              <>
                <Badge tone={statusLook[v.status].tone}>
                  {v.status === "live" ? <Radio aria-hidden /> : null}
                  {statusLook[v.status].label}
                </Badge>
                <span className="text-13 text-text-muted">{formatDateTime(v.createdAt)}</span>
              </>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Dialog>
              <DialogTrigger asChild>
                <Button variant="secondary" disabled={!v}>
                  Test the AI
                </Button>
              </DialogTrigger>
              <SheetContent
                side="right"
                aria-describedby={undefined}
                className="gap-4 overflow-y-auto p-6"
              >
                <DialogTitle>Test the AI</DialogTitle>
                <TestConsole
                  key={currentId}
                  versionId={currentId ?? undefined}
                  versionLabel={v ? `version ${v.version}` : "the live version"}
                />
              </SheetContent>
            </Dialog>
            {v && (v.status !== "draft" || !canApprove) ? (
              <Button
                variant={v.status === "approved" && canApprove ? "secondary" : "primary"}
                onClick={() => void newDraft()}
                disabled={busy}
              >
                <Plus aria-hidden />
                New draft
              </Button>
            ) : null}
            {v?.status === "draft" && canApprove ? (
              <Button onClick={() => void step("approve")} disabled={busy}>
                Approve
              </Button>
            ) : null}
            {v?.status === "approved" && canApprove ? (
              <Button onClick={() => void step("publish")} disabled={busy}>
                Make live
              </Button>
            ) : null}
          </div>
        </div>
        {current.isPending ? (
          <ListSkeleton label="Loading the version" />
        ) : current.isError ? (
          <ListError error={current.error} onRetry={() => void current.refetch()} />
        ) : (
          <Editor
            key={current.data.version.id + current.data.version.status}
            version={current.data.version}
            onSaved={() => void current.refetch()}
          />
        )}
      </div>
    </>
  );
}
