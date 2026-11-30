"use client";

import {
  can,
  conversationStatusLabels,
  handoffReasonLabels,
  languageLabels,
  type Language,
  type LeadStage,
} from "@leadbase/shared";
import {
  Badge,
  Button,
  cn,
  Dialog,
  DialogTitle,
  EmptyState,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  SheetContent,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  Check,
  CheckCheck,
  CircleAlert,
  Clock,
  Contact,
  FileText,
  Hand,
  Lock,
  MessageSquare,
  Paperclip,
  Send,
  UserRound,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ConsentBadges, StageBadge } from "@/components/crm";
import { InlineAlert } from "@/components/inline-alert";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { API_URL } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { useAgents } from "@/lib/crm-api";
import { formatDateTime, formatPhone } from "@/lib/format";
import {
  useConversation,
  useInbox,
  useTemplates,
  waApi,
  type ConversationDetail,
  type ConversationRow,
  type InboxFilter,
  type Message,
  type Template,
} from "@/lib/whatsapp-api";
import { TemplateDialog } from "./template-dialog";

const filters: { value: InboxFilter; label: string }[] = [
  { value: "open", label: "Open" },
  { value: "handoff", label: "Waiting for a person" },
  { value: "mine", label: "Assigned to me" },
  { value: "ai", label: "AI handling" },
  { value: "human", label: "Team handling" },
  { value: "closed", label: "Closed" },
];

const time = (iso: string) =>
  new Intl.DateTimeFormat("en-IN", { timeStyle: "short", timeZone: "Asia/Kolkata" }).format(
    new Date(iso),
  );

/** "Window closes in 3 h" (§3.3), so the team knows when only templates will work. */
function windowLabel(expiresAt: string | null, now: number): string {
  if (!expiresAt) return "No window";
  const left = new Date(expiresAt).getTime() - now;
  if (left <= 0) return "Window closed";
  const h = Math.floor(left / 3_600_000);
  return h >= 1 ? `Window closes in ${h} h` : `Window closes in ${Math.ceil(left / 60_000)} min`;
}

function StatusBadge({ status }: { status: ConversationRow["status"] }) {
  const Icon = status === "ai" ? Bot : status === "human" ? UserRound : Lock;
  return (
    <Badge tone={status === "ai" ? "info" : status === "human" ? "primary" : "neutral"}>
      <Icon aria-hidden />
      {conversationStatusLabels[status]}
    </Badge>
  );
}

function ConversationList({
  rows,
  selected,
  onSelect,
}: {
  rows: ConversationRow[];
  selected: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <ul className="divide-y divide-border" aria-label="Conversations">
      {rows.map((c) => (
        <li key={c.id}>
          <button
            type="button"
            onClick={() => onSelect(c.id)}
            aria-current={c.id === selected ? "true" : undefined}
            className={cn(
              "flex w-full flex-col gap-1 px-3 py-3 text-left hover:bg-subtle",
              c.id === selected && "bg-primary-tint hover:bg-primary-tint",
            )}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="truncate text-sm font-semibold text-text">{c.contact.name}</span>
              <span className="shrink-0 text-xs tabular-nums text-text-muted">
                {c.lastMessageAt ? time(c.lastMessageAt) : ""}
              </span>
            </span>
            <span className="truncate text-13 text-text-muted">
              {c.lastMessage?.direction === "out" ? "You: " : ""}
              {c.lastMessage?.body ?? (c.lastMessage ? `[${c.lastMessage.type}]` : "No messages")}
            </span>
            <span className="flex flex-wrap items-center gap-1.5">
              <StatusBadge status={c.status} />
              {c.handoff?.status === "open" ? (
                <Badge tone="warning">
                  <Hand aria-hidden />
                  {handoffReasonLabels[c.handoff.reason]}
                </Badge>
              ) : null}
              {!c.windowOpen && c.status !== "closed" ? (
                <Badge tone="neutral">
                  <Clock aria-hidden />
                  Template only
                </Badge>
              ) : null}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function MessageStatus({ m }: { m: Message }) {
  if (m.direction === "in") return null;
  if (m.status === "failed")
    return (
      <span className="inline-flex items-center gap-1 text-danger">
        <CircleAlert aria-hidden className="size-3.5" />
        Not delivered{m.error ? `: ${m.error}` : ""}
      </span>
    );
  if (m.status === "read")
    return (
      <span className="inline-flex items-center gap-1">
        <CheckCheck aria-hidden className="size-3.5 text-info" />
        Read
      </span>
    );
  if (m.status === "delivered")
    return (
      <span className="inline-flex items-center gap-1">
        <CheckCheck aria-hidden className="size-3.5" />
        Delivered
      </span>
    );
  if (m.status === "sent")
    return (
      <span className="inline-flex items-center gap-1">
        <Check aria-hidden className="size-3.5" />
        Sent
      </span>
    );
  return <span>Sending…</span>;
}

function senderLabel(m: Message): string {
  if (m.sentBy === "customer") return "Customer";
  if (m.sentBy === "ai") return "AI assistant";
  if (m.sentBy === "system") return "Automatic reply";
  return m.sender?.name ?? "Team";
}

function Bubble({ m }: { m: Message }) {
  const out = m.direction === "out";
  return (
    <li className={cn("flex", out ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[80%] rounded-card px-3 py-2 text-sm",
          out
            ? m.sentBy === "ai"
              ? "bg-info-tint text-text"
              : "bg-primary-tint text-text"
            : "border border-border bg-surface text-text",
        )}
      >
        <p className="mb-1 flex items-center gap-1 text-xs font-medium text-text-muted">
          {m.sentBy === "ai" ? <Bot aria-hidden className="size-3.5" /> : null}
          {senderLabel(m)}
          {m.templateName ? ` · template ${m.templateName}` : ""}
        </p>
        {m.mediaFileId ? (
          m.mediaFile?.mime.startsWith("image/") ? (
            // Media is served by the API after a permission check (§4.1); next/image can't send cookies.
            // eslint-disable-next-line @next/next/no-img-element -- authenticated API image
            <img
              src={`${API_URL}/api/media/${m.mediaFileId}`}
              alt={m.body ? `Image: ${m.body}` : "Image from the customer"}
              className="mb-1 max-h-64 rounded-input"
            />
          ) : (
            <a
              href={`${API_URL}/api/media/${m.mediaFileId}`}
              target="_blank"
              rel="noreferrer"
              className="mb-1 inline-flex items-center gap-1 text-primary underline"
            >
              <Paperclip aria-hidden className="size-4" />
              Open {m.type}
            </a>
          )
        ) : null}
        {m.body ? <p className="whitespace-pre-wrap break-words">{m.body}</p> : null}
        <p className="mt-1 flex justify-end gap-2 text-xs text-text-muted">
          <MessageStatus m={m} />
          <time dateTime={m.createdAt}>{time(m.createdAt)}</time>
        </p>
      </div>
    </li>
  );
}

function Composer({
  detail,
  canReply,
  onTemplate,
}: {
  detail: ConversationDetail;
  canReply: boolean;
  onTemplate: () => void;
}) {
  const qc = useQueryClient();
  const [body, setBody] = useState("");
  const [pending, setPending] = useState(false);
  const c = detail.conversation;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    setPending(true);
    try {
      await waApi.send(c.id, body.trim());
      setBody("");
      await qc.invalidateQueries({ queryKey: ["inbox"] });
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  if (!canReply)
    return (
      <p className="border-t border-border p-3 text-13 text-text-muted">
        You can read this conversation but not reply.
      </p>
    );
  if (c.suppressed)
    return (
      <div className="border-t border-border p-3">
        <InlineAlert>This contact asked us to stop. Nothing can be sent to them.</InlineAlert>
      </div>
    );
  if (!c.windowOpen)
    return (
      <div className="flex flex-col gap-2 border-t border-border p-3">
        <InlineAlert tone="info">
          The 24-hour window has closed, so WhatsApp only allows approved templates. It opens again
          when the customer writes.
        </InlineAlert>
        <div>
          <Button onClick={onTemplate}>
            <FileText aria-hidden />
            Send a template
          </Button>
        </div>
      </div>
    );
  return (
    <form
      onSubmit={(e) => void onSubmit(e)}
      className="flex flex-col gap-2 border-t border-border p-3"
    >
      <label htmlFor="reply" className="sr-only">
        Reply to {detail.contact.name}
      </label>
      <textarea
        id="reply"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void onSubmit(e);
        }}
        rows={3}
        maxLength={4096}
        placeholder={
          c.status === "ai" ? "Replying takes the conversation over from the AI" : "Type a reply"
        }
        className="w-full rounded-input border border-border-control bg-surface px-3 py-2 text-sm text-text"
      />
      <div className="flex items-center justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onTemplate}>
          <FileText aria-hidden />
          Template
        </Button>
        <span className="flex items-center gap-2">
          <span className="text-xs text-text-muted">Ctrl+Enter to send</span>
          <Button type="submit" disabled={pending || !body.trim()}>
            <Send aria-hidden />
            Send
          </Button>
        </span>
      </div>
    </form>
  );
}

function ContactPanel({ detail, canAssign }: { detail: ConversationDetail; canAssign: boolean }) {
  const qc = useQueryClient();
  const agents = useAgents();
  const { contact, conversation: c } = detail;
  async function assign(value: string) {
    try {
      await waApi.assign(c.id, value === "none" ? null : value);
      await qc.invalidateQueries({ queryKey: ["inbox"] });
      toast.success("Assigned");
    } catch (err) {
      toastError(err);
    }
  }
  return (
    <aside aria-label="Contact" className="flex flex-col gap-4 p-4 text-sm">
      <div>
        <h2 className="text-base font-semibold text-text">
          <Link href={`/contacts/detail/?id=${contact.id}`} className="hover:underline">
            {contact.name}
          </Link>
        </h2>
        <p className="font-mono text-13 text-text-muted">{formatPhone(c.e164)}</p>
        {contact.email ? <p className="text-13 text-text-muted">{contact.email}</p> : null}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-13">
        <dt className="text-text-muted">Language</dt>
        <dd>{languageLabels[c.language as Language] ?? c.language}</dd>
        <dt className="text-text-muted">Owner</dt>
        <dd>{contact.owner?.name ?? "Unassigned"}</dd>
        <dt className="text-text-muted">Client</dt>
        <dd>{contact.existingClient ? "Existing client" : "No"}</dd>
      </dl>
      <div>
        <p className="mb-1.5 text-13 font-medium text-text">Consent</p>
        <ConsentBadges consent={detail.consent} />
      </div>
      {contact.leads.length ? (
        <div>
          <p className="mb-1.5 text-13 font-medium text-text">Leads</p>
          <ul className="flex flex-col gap-1.5">
            {contact.leads.map((l) => (
              <li key={l.id}>
                <Link
                  href={`/leads/detail/?id=${l.id}`}
                  className="inline-flex items-center gap-2 hover:underline"
                >
                  <StageBadge stage={l.stage as LeadStage} />
                  <span className="text-13 text-text-muted">{formatDateTime(l.createdAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {canAssign ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="assignee" className="text-13 font-medium text-text">
            Assigned to
          </label>
          <Select value={c.assignee?.id ?? "none"} onValueChange={(v) => void assign(v)}>
            <SelectTrigger id="assignee">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Nobody</SelectItem>
              {(agents.data?.agents ?? []).map((a) => (
                <SelectItem key={a.id} value={a.id}>
                  {a.name}
                  {a.onDuty ? " (on duty)" : ""}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : (
        <p className="text-13 text-text-muted">Assigned to {c.assignee?.name ?? "nobody"}</p>
      )}
    </aside>
  );
}

function Thread({
  id,
  canReply,
  canAssign,
  templates,
}: {
  id: string;
  canReply: boolean;
  canAssign: boolean;
  templates: Template[];
}) {
  const qc = useQueryClient();
  const { data, isPending, isError, error, refetch } = useConversation(id);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [contactOpen, setContactOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const end = useRef<HTMLLIElement>(null);
  const { data: me } = useMe();

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [data?.messages.length]);

  async function setStatus(status: "ai" | "human" | "closed") {
    try {
      await waApi.setStatus(id, status);
      await qc.invalidateQueries({ queryKey: ["inbox"] });
      toast.success(
        status === "ai"
          ? "The AI will answer again"
          : status === "closed"
            ? "Closed"
            : "You're handling this",
      );
    } catch (err) {
      toastError(err);
    }
  }
  async function accept(handoffId: string) {
    try {
      await waApi.acceptHandoff(handoffId);
      await qc.invalidateQueries({ queryKey: ["inbox"] });
      toast.success("You've taken this conversation");
    } catch (err) {
      toastError(err);
    }
  }

  // "e" closes the conversation (§9), unless the user is typing.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.key === "e" && canReply && data && data.conversation.status !== "closed")
        void setStatus("closed");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (isPending)
    return (
      <div className="p-4">
        <ListSkeleton label="Loading the conversation" />
      </div>
    );
  if (isError)
    return (
      <div className="p-4">
        <ListError error={error} onRetry={() => void refetch()} />
      </div>
    );
  const c = data.conversation;
  const h = data.handoff;

  return (
    <div className="flex min-h-0 flex-1">
      <section
        aria-label={`Conversation with ${data.contact.name}`}
        className="flex min-w-0 flex-1 flex-col"
      >
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-text">{data.contact.name}</h2>
            <StatusBadge status={c.status} />
            <Badge tone={c.windowOpen ? "success" : "warning"}>
              <Clock aria-hidden />
              {windowLabel(c.windowExpiresAt, now)}
            </Badge>
          </div>
          <div className="flex flex-wrap gap-2">
            {/* Below xl the contact panel doesn't fit beside the thread, so it opens on demand. */}
            <Button
              size="sm"
              variant="secondary"
              className="xl:hidden"
              onClick={() => setContactOpen(true)}
            >
              <Contact aria-hidden />
              Contact
            </Button>
            {canReply ? (
              <>
                {c.status !== "human" ? (
                  <Button size="sm" variant="secondary" onClick={() => void setStatus("human")}>
                    <UserRound aria-hidden />
                    Take over
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void setStatus("ai")}
                    disabled={c.suppressed}
                  >
                    <Bot aria-hidden />
                    Hand back to AI
                  </Button>
                )}
                {c.status !== "closed" ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void setStatus("closed")}
                    aria-keyshortcuts="e"
                  >
                    <X aria-hidden />
                    Close
                  </Button>
                ) : null}
              </>
            ) : null}
          </div>
        </header>
        {h ? (
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-b border-warning/30 bg-warning-tint px-4 py-2 text-13 text-warning"
            role="status"
          >
            <span className="inline-flex items-center gap-2">
              <Hand aria-hidden className="size-4" />
              Handed to the team: {handoffReasonLabels[h.reason]}.{" "}
              {h.status === "accepted"
                ? `${h.assignee?.name ?? "Someone"} is handling it.`
                : `Waiting since ${time(h.createdAt)}${h.assignee ? `, assigned to ${h.assignee.name}` : ""}.`}
            </span>
            {h.status === "open" && canReply ? (
              <Button size="sm" onClick={() => void accept(h.id)}>
                {h.assignee?.id === me?.user.id ? "Accept" : "Take it"}
              </Button>
            ) : null}
          </div>
        ) : null}
        <ol
          className="flex flex-1 flex-col gap-2 overflow-y-auto bg-bg p-4"
          aria-label="Messages"
          aria-live="polite"
        >
          {data.messages.map((m) => (
            <Bubble key={m.id} m={m} />
          ))}
          <li ref={end} aria-hidden />
        </ol>
        <Composer detail={data} canReply={canReply} onTemplate={() => setTemplateOpen(true)} />
      </section>
      <div className="hidden w-80 shrink-0 overflow-y-auto border-l border-border xl:block">
        <ContactPanel detail={data} canAssign={canAssign} />
      </div>
      <Dialog open={contactOpen} onOpenChange={setContactOpen}>
        <SheetContent side="right" aria-describedby={undefined} className="overflow-y-auto">
          <DialogTitle className="sr-only">Contact details</DialogTitle>
          <ContactPanel detail={data} canAssign={canAssign} />
        </SheetContent>
      </Dialog>
      <TemplateDialog
        open={templateOpen}
        onOpenChange={setTemplateOpen}
        conversationId={id}
        contactName={data.contact.name}
        language={c.language}
        templates={templates}
      />
    </div>
  );
}

export function InboxView() {
  const router = useRouter();
  const params = useSearchParams();
  const selected = params.get("c");
  const [filter, setFilter] = useState<InboxFilter>("open");
  const [q, setQ] = useState("");
  const { data: me } = useMe();
  const perms = me?.permissions ?? {};
  const canReply = can(perms, "inbox.reply");
  const canAssign = can(perms, "inbox.reply", "all");
  const inbox = useInbox(filter, q.trim());
  const templates = useTemplates(canReply);
  const approved = useMemo(
    () => (templates.data?.templates ?? []).filter((t) => t.status === "APPROVED"),
    [templates.data],
  );
  const rows = inbox.data?.conversations ?? [];

  const select = (id: string) => router.replace(`/inbox/?c=${id}`, { scroll: false });

  // j/k move through the list (§9).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (e.key !== "j" && e.key !== "k") return;
      const i = rows.findIndex((r) => r.id === selected);
      const next = rows[e.key === "j" ? Math.min(rows.length - 1, i + 1) : Math.max(0, i - 1)];
      if (next) select(next.id);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] min-h-0 bg-surface">
      <div
        className={cn(
          "flex w-full shrink-0 flex-col border-r border-border md:w-80 lg:w-96",
          selected && "hidden md:flex",
        )}
      >
        <div className="flex flex-col gap-2 border-b border-border p-3">
          <h1 className="font-display text-2xl text-text">Inbox</h1>
          <label htmlFor="inbox-search" className="sr-only">
            Search conversations
          </label>
          <Input
            id="inbox-search"
            type="search"
            placeholder="Search name or number"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <label htmlFor="inbox-filter" className="sr-only">
            Show
          </label>
          <Select value={filter} onValueChange={(v) => setFilter(v as InboxFilter)}>
            <SelectTrigger id="inbox-filter">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {filters.map((f) => (
                <SelectItem key={f.value} value={f.value}>
                  {f.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex-1 overflow-y-auto">
          {inbox.isPending ? (
            <div className="p-3">
              <ListSkeleton label="Loading conversations" />
            </div>
          ) : inbox.isError ? (
            <div className="p-3">
              <ListError error={inbox.error} onRetry={() => void inbox.refetch()} />
            </div>
          ) : rows.length === 0 ? (
            <div className="p-3">
              <EmptyState
                className="border-0"
                icon={MessageSquare}
                title="No conversations"
                description={
                  filter === "open"
                    ? "When customers message the WhatsApp number, they appear here."
                    : "Nothing matches this filter."
                }
              />
            </div>
          ) : (
            <ConversationList rows={rows} selected={selected} onSelect={select} />
          )}
        </div>
      </div>
      <div className={cn("min-w-0 flex-1 flex-col", selected ? "flex" : "hidden md:flex")}>
        {selected ? (
          <>
            <div className="border-b border-border px-3 py-2 md:hidden">
              <Button variant="ghost" size="sm" onClick={() => router.replace("/inbox/")}>
                Back to conversations
              </Button>
            </div>
            <Thread
              key={selected}
              id={selected}
              canReply={canReply}
              canAssign={canAssign}
              templates={approved}
            />
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center p-6">
            <EmptyState
              className="border-0"
              icon={MessageSquare}
              title="Choose a conversation"
              description="Use j and k to move through the list."
            />
          </div>
        )}
      </div>
    </div>
  );
}
