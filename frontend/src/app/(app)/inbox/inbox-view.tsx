"use client";

import { allowsCharacterShortcut, useCharacterShortcuts } from "@/lib/list-keys";

import {
  can,
  conversationStatusLabels,
  handoffReasonLabels,
  languageLabels,
  type Language,
  type LeadStage,
} from "@leadbase/shared";
import {
  Avatar,
  Badge,
  Button,
  SegmentedControl,
  SegmentedItem,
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
  Tooltip,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpRight,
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
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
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

const filters: { value: InboxFilter; label: string; title: string }[] = [
  { value: "open", label: "Open", title: "Open" },
  { value: "handoff", label: "Handoff", title: "Waiting for a person" },
  { value: "mine", label: "Mine", title: "Assigned to me" },
  { value: "ai", label: "AI", title: "AI handling" },
  { value: "human", label: "Team", title: "Team handling" },
  { value: "closed", label: "Closed", title: "Closed" },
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
              "flex w-full gap-3 px-4 py-3 text-left transition-colors duration-100 hover:bg-subtle",
              c.id === selected &&
                "bg-primary-tint shadow-[inset_2px_0_0_var(--lb-primary)] hover:bg-primary-tint",
            )}
          >
            <Avatar name={c.contact.name} size="md" className="mt-0.5" />
            <span className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="flex items-baseline justify-between gap-2">
                <span className="truncate text-sm font-semibold text-text">{c.contact.name}</span>
                <span className="shrink-0 text-xs tabular-nums text-text-muted">
                  {c.lastMessageAt ? time(c.lastMessageAt) : ""}
                </span>
              </span>
              <span className="truncate text-13 text-text-muted">
                {c.lastMessage?.direction === "out" ? "You: " : ""}
                {c.lastMessage?.body ?? (c.lastMessage ? `[${c.lastMessage.type}]` : "No messages")}
              </span>
              <span className="flex flex-wrap items-center gap-1.5 pt-0.5">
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

function Bubble({
  m,
  onPromotionalConsent,
}: {
  m: Message;
  onPromotionalConsent?: (id: string) => void;
}) {
  const out = m.direction === "out";
  return (
    <li className={cn("flex", out ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[80%] rounded-card px-3.5 py-2.5 text-sm shadow-xs",
          out
            ? m.sentBy === "ai"
              ? "border border-info-border bg-info-tint text-text"
              : "border border-primary-soft bg-primary-tint text-text"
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
        {m.direction === "in" &&
        m.sentBy === "customer" &&
        m.body?.trim() &&
        onPromotionalConsent ? (
          <button
            type="button"
            onClick={() => onPromotionalConsent(m.id)}
            className="mt-2 text-xs font-medium text-primary underline underline-offset-2"
          >
            Record promotional opt-in from this message
          </button>
        ) : null}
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

/** One titled block in the contact panel. The first block has no rule above it. */
function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-border pt-4 first:border-t-0 first:pt-0">
      <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.09em] text-text-muted">
        {title}
      </h3>
      {children}
    </section>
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
    <aside aria-label="Contact" className="flex flex-col gap-4 bg-surface p-5 text-sm">
      <div className="flex items-start gap-3">
        <Avatar name={contact.name} size="lg" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-semibold tracking-tight text-text">
            {contact.name}
          </h2>
          {c.e164 ? (
            <p className="mt-0.5 font-mono text-13 tabular-nums text-text-muted">
              {formatPhone(c.e164)}
            </p>
          ) : (
            <p className="mt-0.5 text-13 text-text-muted">WhatsApp identity</p>
          )}
          {contact.email ? (
            <p className="truncate text-13 text-text-muted">{contact.email}</p>
          ) : null}
        </div>
        <Tooltip content="Open contact record" side="left">
          <Button asChild variant="ghost" size="icon" className="size-8 shrink-0">
            <Link href={`/contacts/detail/?id=${contact.id}`} aria-label="Open contact record">
              <ArrowUpRight aria-hidden className="size-4" />
            </Link>
          </Button>
        </Tooltip>
      </div>

      <PanelSection title="Conversation">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-13">
          <dt className="text-text-muted">Language</dt>
          <dd className="text-text">{languageLabels[c.language as Language] ?? c.language}</dd>
          <dt className="text-text-muted">Owner</dt>
          <dd className="text-text">{contact.owner?.name ?? "Unassigned"}</dd>
          <dt className="text-text-muted">Client</dt>
          <dd className="text-text">{contact.existingClient ? "Existing client" : "No"}</dd>
        </dl>
      </PanelSection>

      <PanelSection title="Consent">
        <div className="rounded-card border border-border bg-subtle/50 p-3">
          <ConsentBadges consent={detail.consent} />
        </div>
      </PanelSection>

      {detail.prospect ? (
        <PanelSection title="Prospect">
          <Link
            href={`/sourcing/prospects/detail/?id=${detail.prospect.id}`}
            className="flex items-center justify-between rounded-input border border-border px-2.5 py-2 text-13 font-medium text-primary hover:bg-subtle"
          >
            <span>{detail.prospect.name}</span>
            <ArrowUpRight aria-hidden className="size-4" />
          </Link>
          <p className="mt-1 text-xs text-text-muted">
            {detail.prospect.status.replace(/_/g, " ")} ·{" "}
            {detail.prospect.owner?.name ?? "Unassigned"}
          </p>
        </PanelSection>
      ) : null}

      {contact.leads.length ? (
        <PanelSection title="Leads">
          <ul className="flex flex-col gap-1.5">
            {contact.leads.map((l) => (
              <li key={l.id}>
                <Link
                  href={`/leads/detail/?id=${l.id}`}
                  className="flex items-center justify-between gap-2 rounded-input border border-border px-2.5 py-1.5 hover:border-border-strong hover:bg-subtle"
                >
                  <StageBadge stage={l.stage as LeadStage} />
                  <span className="text-xs text-text-muted">{formatDateTime(l.createdAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </PanelSection>
      ) : null}

      <PanelSection title="Assigned to">
        {canAssign ? (
          <Select value={c.assignee?.id ?? "none"} onValueChange={(v) => void assign(v)}>
            <SelectTrigger id="assignee" aria-label="Assigned to">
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
        ) : (
          <p className="text-13 text-text-muted">{c.assignee?.name ?? "Nobody"}</p>
        )}
      </PanelSection>
    </aside>
  );
}

type InboxMode = "single" | "split" | "full";

/**
 * Pane layout from the measured content width, not the viewport (blueprint /inbox/):
 * 1160 px or more gives list, thread and contact rail; 800–1159 gives list and thread with
 * the contact in a drawer; below 800 gives one pane at a time.
 */
function useInboxMode() {
  // A callback ref (state) so the observer attaches whenever the card actually mounts.
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number>(() => {
    if (typeof window === "undefined") return 1200;
    const vw = window.innerWidth;
    const sidebar = vw >= 1024 ? 264 : 0;
    return vw - sidebar - (vw >= 1024 ? 32 : 0);
  });
  useEffect(() => {
    if (!el) return;
    const set = () => setWidth(el.clientWidth);
    set();
    window.addEventListener("resize", set);
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => {
      window.removeEventListener("resize", set);
      ro.disconnect();
    };
  }, [el]);
  const mode: InboxMode = width >= 1160 ? "full" : width >= 800 ? "split" : "single";
  return { ref: setEl, mode };
}

function Thread({
  id,
  canReply,
  canAssign,
  templates,
  mode,
}: {
  id: string;
  canReply: boolean;
  canAssign: boolean;
  templates: Template[];
  mode: InboxMode;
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

  async function recordPromotionalConsent(messageId: string) {
    try {
      await waApi.recordPromotionalConsent(id, messageId);
      await qc.invalidateQueries({ queryKey: ["inbox"] });
      toast.success("Promotional WhatsApp opt-in recorded");
    } catch (err) {
      toastError(err);
    }
  }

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

  const shortcuts = useCharacterShortcuts();
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!allowsCharacterShortcut(e)) return;
      if (e.key === "e" && !e.repeat && canReply && data && data.conversation.status !== "closed")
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
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border bg-surface px-4 py-3 sm:px-5">
          <div className="basis-56 flex-1 min-w-0 items-center gap-3 flex">
            <Avatar name={data.contact.name} size="lg" />
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <h2 className="max-w-full truncate text-[15px] font-semibold tracking-tight text-text">
                  {data.contact.name}
                </h2>
                <span className="whitespace-nowrap font-mono text-xs tabular-nums text-text-muted">
                  {formatPhone(c.e164)}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <StatusBadge status={c.status} />
                <Badge tone={c.windowOpen ? "success" : "warning"}>
                  <Clock aria-hidden />
                  {windowLabel(c.windowExpiresAt, now)}
                </Badge>
              </div>
            </div>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            {/* When the content is too narrow for the contact rail, it opens on demand. */}
            {mode !== "full" ? (
              <Button size="sm" variant="secondary" onClick={() => setContactOpen(true)}>
                <Contact aria-hidden />
                Contact
              </Button>
            ) : null}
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
                  <Tooltip
                    content={shortcuts ? "Close conversation (E)" : "Close conversation"}
                    side="left"
                  >
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-9 max-lg:size-11"
                      onClick={() => void setStatus("closed")}
                      aria-keyshortcuts={shortcuts ? "e" : undefined}
                      aria-label="Close conversation"
                    >
                      <X aria-hidden className="size-4" />
                    </Button>
                  </Tooltip>
                ) : null}
              </>
            ) : null}
          </div>
        </header>
        {h ? (
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-b border-warning-border bg-warning-tint px-5 py-2.5 text-13 font-medium text-warning"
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
          className="flex flex-1 flex-col gap-3 overflow-y-auto bg-bg p-5"
          aria-label="Messages"
          aria-live="polite"
        >
          {data.messages.map((m) => (
            <Bubble
              key={m.id}
              m={m}
              onPromotionalConsent={(messageId) => void recordPromotionalConsent(messageId)}
            />
          ))}
          <li ref={end} aria-hidden />
        </ol>
        <Composer detail={data} canReply={canReply} onTemplate={() => setTemplateOpen(true)} />
      </section>
      {mode === "full" ? (
        <div className="w-[300px] shrink-0 overflow-y-auto border-l border-border bg-surface">
          <ContactPanel detail={data} canAssign={canAssign} />
        </div>
      ) : null}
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
  const { ref: paneRef, mode } = useInboxMode();

  const select = (id: string) => router.replace(`/inbox/?c=${id}`, { scroll: false });

  // j/k move through the list (§9).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!allowsCharacterShortcut(e)) return;
      if (e.key !== "j" && e.key !== "k") return;
      const i = rows.findIndex((r) => r.id === selected);
      const next = rows[e.key === "j" ? Math.min(rows.length - 1, i + 1) : Math.max(0, i - 1)];
      if (next) select(next.id);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="flex h-[calc(100dvh-3.5rem)] min-h-0 bg-bg md:h-[calc(100dvh-4rem)] lg:p-4">
      <div
        ref={paneRef}
        className="flex min-h-0 w-full overflow-hidden bg-surface lg:rounded-card lg:border lg:border-border lg:shadow-xs"
      >
        <div
          className={cn(
            "flex shrink-0 flex-col border-r border-border",
            mode === "single"
              ? cn("w-full", selected && "hidden")
              : mode === "split"
                ? "w-[280px]"
                : "w-[300px]",
          )}
        >
          <div className="flex flex-col gap-3 border-b border-border px-3 py-3.5">
            <div className="flex items-center justify-between gap-2 px-1">
              <h1 className="text-base font-semibold tracking-tight text-text">Inbox</h1>
              {inbox.data ? (
                <span className="text-xs tabular-nums text-text-muted">
                  {inbox.data.conversations.length} shown
                </span>
              ) : null}
            </div>
            <label htmlFor="inbox-search" className="sr-only">
              Search conversations
            </label>
            <div className="relative">
              <MessageSquare
                aria-hidden
                className="pointer-events-none absolute left-3 top-2.5 size-4 text-text-subtle"
              />
              <Input
                id="inbox-search"
                type="search"
                placeholder="Search name or number…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                className="pl-9"
              />
            </div>
            <SegmentedControl
              label="Show conversations"
              className="w-fit max-w-full max-[360px]:flex-wrap"
            >
              {filters.map((f) => (
                <SegmentedItem
                  key={f.value}
                  active={filter === f.value}
                  title={f.title}
                  onClick={() => setFilter(f.value)}
                  className="px-2"
                >
                  {f.label}
                </SegmentedItem>
              ))}
            </SegmentedControl>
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
        <div
          className={cn(
            "min-w-0 flex-1 flex-col",
            mode === "single" && !selected ? "hidden" : "flex",
          )}
        >
          {selected ? (
            <>
              {mode === "single" ? (
                <div className="border-b border-border px-3 py-2">
                  <Button variant="ghost" size="sm" onClick={() => router.replace("/inbox/")}>
                    Back to conversations
                  </Button>
                </div>
              ) : null}
              <Thread
                key={selected}
                id={selected}
                canReply={canReply}
                canAssign={canAssign}
                templates={approved}
                mode={mode}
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
    </div>
  );
}
