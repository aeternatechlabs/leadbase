"use client";

import { can } from "@leadbase/shared";
import {
  consentChannelLabels,
  consentChannels,
  type ConsentChannel,
  type LeadStage,
} from "@leadbase/shared";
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
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  Input,
  Label,
  cn,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import {
  Ban,
  Bookmark,
  Check,
  ChevronDown,
  CircleCheck,
  CircleDashed,
  Clock,
  Trash2,
  X,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { ApiError } from "@/lib/api";
import { toastError } from "@/lib/admin-api";
import { useMe } from "@/lib/auth";
import {
  crmApi,
  crmKeys,
  useViews,
  type ConsentSource,
  type ConsentStatus,
  type ViewModule,
} from "@/lib/crm-api";
import { stageLabel } from "@/lib/format";

const stageTone: Record<
  LeadStage,
  "neutral" | "primary" | "success" | "warning" | "danger" | "info"
> = {
  new: "info",
  contacted: "primary",
  qualified: "primary",
  discovery_booked: "primary",
  proposal_sent: "warning",
  won: "success",
  lost: "neutral",
  nurture: "neutral",
  do_not_contact: "danger",
};

/** Stage badge. The text carries the meaning; colour only helps (§9). */
export function StageBadge({ stage }: { stage: string }) {
  return <Badge tone={stageTone[stage as LeadStage] ?? "primary"}>{stageLabel(stage)}</Badge>;
}

const consentLook: Record<
  ConsentStatus,
  { tone: "success" | "warning" | "danger" | "neutral"; icon: typeof Check; label: string }
> = {
  active: { tone: "success", icon: CircleCheck, label: "Allowed" },
  expired: { tone: "warning", icon: Clock, label: "Expired" },
  withdrawn: { tone: "danger", icon: Ban, label: "Stopped" },
  none: { tone: "neutral", icon: CircleDashed, label: "No consent" },
};

/** One badge per channel (§10), each with an icon and text so colour is never the only signal. */
export function ConsentBadges({ consent }: { consent: Record<ConsentChannel, ConsentStatus> }) {
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Consent by channel">
      {consentChannels.map((ch) => {
        const look = consentLook[consent[ch]];
        const Icon = look.icon;
        return (
          <li key={ch}>
            <Badge tone={look.tone}>
              <Icon aria-hidden />
              {consentChannelLabels[ch]}: {look.label}
            </Badge>
          </li>
        );
      })}
    </ul>
  );
}

/** A multi-select filter in a menu. The selection lives in the URL. */
export function FilterMenu({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: { value: string; label: string }[];
  selected: string[];
  onChange: (values: string[]) => void;
}) {
  const count = selected.length;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="secondary"
          size="sm"
          aria-label={count ? `${label}, ${count} selected` : label}
        >
          {label}
          {count ? (
            <span className="rounded-full bg-primary-tint px-1.5 text-xs text-primary">
              {count}
            </span>
          ) : null}
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
        {options.map((o) => (
          <DropdownMenuCheckboxItem
            key={o.value}
            checked={selected.includes(o.value)}
            onCheckedChange={(on) =>
              onChange(on ? [...selected, o.value] : selected.filter((v) => v !== o.value))
            }
          >
            {o.label}
          </DropdownMenuCheckboxItem>
        ))}
        {count ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onChange([])}>
              <X aria-hidden />
              Clear
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Saved views (§12): a view is the list's URL query with a name. Personal by default; admins can
 * share one with everyone.
 */
export function SavedViews({
  module,
  query,
  onApply,
  builtIn,
  quiet,
}: {
  module: ViewModule;
  query: string;
  onApply: (query: string) => void;
  /** Fixed views shipped with the list. They replace "All records" and can't be deleted. */
  builtIn?: { name: string; query: string }[];
  /** Borderless, for a toolbar whose filters carry the borders */
  quiet?: boolean;
}) {
  const views = useViews(module);
  const me = useMe().data;
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [shared, setShared] = useState(false);
  const [error, setError] = useState<string>();
  const isAdmin = me ? can(me.permissions, "users.manage") : false;
  const current =
    builtIn?.find((v) => v.query === query) ?? views.data?.views.find((v) => v.query === query);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Name the view.");
      return;
    }
    try {
      await crmApi.createView({ module, name: name.trim(), query, shared });
      await qc.invalidateQueries({ queryKey: crmKeys.views(module) });
      toast.success(`Saved "${name.trim()}"`);
      setOpen(false);
      setName("");
      setShared(false);
      setError(undefined);
    } catch (err) {
      if (err instanceof ApiError && err.details?.name) setError(err.details.name[0]);
      else toastError(err);
    }
  }

  async function remove(id: string, viewName: string) {
    try {
      await crmApi.deleteView(id);
      await qc.invalidateQueries({ queryKey: crmKeys.views(module) });
      toast.success(`Deleted "${viewName}"`);
    } catch (err) {
      toastError(err);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant={quiet ? "ghost" : "secondary"} size="sm">
            <Bookmark aria-hidden />
            {current ? current.name : "Views"}
            <ChevronDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          {builtIn ? (
            builtIn.map((v) => (
              <DropdownMenuItem key={`built-in:${v.name}`} onSelect={() => onApply(v.query)}>
                {v.query === query ? <Check aria-hidden /> : <span className="w-4" />}
                <span className="truncate">{v.name}</span>
                <span className="ml-auto text-xs text-text-muted">Built-in</span>
              </DropdownMenuItem>
            ))
          ) : (
            <DropdownMenuItem onSelect={() => onApply("")}>All records</DropdownMenuItem>
          )}
          {views.data?.views.length ? <DropdownMenuSeparator /> : null}
          {views.data?.views.map((v) => (
            <div key={v.id} className="flex items-center">
              <DropdownMenuItem className="flex-1" onSelect={() => onApply(v.query)}>
                {v.query === query ? <Check aria-hidden /> : <span className="w-4" />}
                <span className="truncate">{v.name}</span>
                {v.shared ? <span className="ml-auto text-xs text-text-muted">Shared</span> : null}
              </DropdownMenuItem>
              {v.mine || (v.shared && isAdmin) ? (
                <button
                  type="button"
                  aria-label={`Delete view ${v.name}`}
                  onClick={() => void remove(v.id, v.name)}
                  className="rounded-md p-1.5 text-text-muted hover:bg-danger-tint hover:text-danger"
                >
                  <Trash2 aria-hidden className="size-4" />
                </button>
              ) : null}
            </div>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setOpen(true)} disabled={!query}>
            <Bookmark aria-hidden />
            Save current filters…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save this view</DialogTitle>
            <DialogDescription>
              It keeps the current filters and sort. Anyone you share the page link with sees the
              same list, limited to what they are allowed to see.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void save(e)} noValidate className="flex flex-col gap-4">
            <Field id="view-name" label="Name" error={error}>
              <Input
                id="view-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={60}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "view-name-error" : undefined}
                autoFocus
              />
            </Field>
            {isAdmin ? (
              <div className="flex items-center gap-2">
                <Checkbox
                  id="view-shared"
                  checked={shared}
                  onCheckedChange={(v) => setShared(v === true)}
                />
                <Label htmlFor="view-shared">Share with everyone</Label>
              </div>
            ) : null}
            <DialogFooter>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Save view</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

/**
 * The consent source a person must give when they enter or import someone (§10): which channels
 * the customer agreed to, and how. Leaving every channel unticked is allowed; the record then has
 * no permission to contact until one is recorded.
 */
export function ConsentSourceFields({
  value,
  onChange,
  error,
  idPrefix,
}: {
  value: ConsentSource;
  onChange: (v: ConsentSource) => void;
  error?: string;
  idPrefix: string;
}) {
  return (
    <fieldset className="flex flex-col gap-3 rounded-input border border-border p-3">
      <legend className="float-left w-full text-13 font-medium text-text">Consent source</legend>
      <p className="text-13 text-text-muted">
        Tick only what the customer agreed to. Calls and AI calls about an enquiry are allowed for 7
        days, then need a new enquiry.
      </p>
      <div className="flex flex-wrap gap-4">
        {consentChannels.map((ch) => (
          <div key={ch} className="flex items-center gap-2">
            <Checkbox
              id={`${idPrefix}-${ch}`}
              checked={value.channels.includes(ch)}
              onCheckedChange={(on) =>
                onChange({
                  ...value,
                  channels:
                    on === true ? [...value.channels, ch] : value.channels.filter((c) => c !== ch),
                })
              }
            />
            <Label htmlFor={`${idPrefix}-${ch}`}>{consentChannelLabels[ch]}</Label>
          </div>
        ))}
      </div>
      <Field
        id={`${idPrefix}-evidence`}
        label="How and when did they agree?"
        hint="For example: asked for a callback at the Bengaluru expo on 27 Nov 2026."
        error={error}
      >
        <textarea
          id={`${idPrefix}-evidence`}
          value={value.evidence}
          onChange={(e) => onChange({ ...value, evidence: e.target.value })}
          maxLength={500}
          rows={2}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${idPrefix}-evidence-error` : `${idPrefix}-evidence-hint`}
          className={cn(
            "w-full rounded-input border border-border-control bg-surface px-3 py-2 text-sm text-text placeholder:text-text-muted aria-invalid:border-danger",
          )}
        />
      </Field>
    </fieldset>
  );
}

/**
 * A row of toggle buttons for switching a list's view (table/board, task views). It changes what
 * one list shows rather than switching between panels, so it is a button group with aria-pressed,
 * not ARIA tabs.
 */
export function ViewSwitch<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: { value: T; label: string; icon?: typeof Check }[];
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "inline-flex max-w-full overflow-x-auto rounded-input border border-border bg-subtle p-0.5 [scrollbar-width:none]",
        className,
      )}
    >
      {options.map((o) => {
        const active = o.value === value;
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(o.value)}
            className={cn(
              "inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 text-13 font-medium transition-colors duration-150",
              active
                ? "bg-surface text-text shadow-[0_0_0_1px_var(--lb-border)]"
                : "text-text-muted hover:text-text",
            )}
          >
            {Icon ? <Icon aria-hidden className="size-4" /> : null}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Downloads a file from the API with the session cookie (export, §12). */
export async function downloadFromApi(url: string, fallbackName: string) {
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(body?.error?.message ?? "The download didn't work. Please try again.");
  }
  const name =
    /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  const blob = await res.blob();
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}
