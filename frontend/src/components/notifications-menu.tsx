"use client";

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  cn,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Bell } from "lucide-react";
import { useRouter } from "next/navigation";
import { crmApi, crmKeys, useNotifications } from "@/lib/crm-api";
import { formatDateTime } from "@/lib/format";

/** In-app notifications (MASTER-PLAN §14). New ones arrive over SSE and refresh this list. */
export function NotificationsMenu() {
  const list = useNotifications();
  const qc = useQueryClient();
  const router = useRouter();
  const unread = list.data?.unread ?? 0;

  async function open(id: string, link: string | null) {
    await crmApi.markRead(id).catch(() => undefined);
    void qc.invalidateQueries({ queryKey: crmKeys.notifications });
    if (link) router.push(link);
  }

  async function readAll() {
    await crmApi.markRead().catch(() => undefined);
    void qc.invalidateQueries({ queryKey: crmKeys.notifications });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          // The name includes the badge's own text ("9+"), so what is read matches what is shown.
          aria-label={
            unread ? `Notifications, ${unread > 9 ? "9+" : String(unread)} unread` : "Notifications"
          }
        >
          <Bell aria-hidden />
          {unread ? (
            <span
              aria-hidden
              className="absolute right-1 top-1 flex min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-semibold leading-4 text-white"
            >
              {unread > 9 ? "9+" : unread}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80">
        <DropdownMenuLabel className="flex items-center justify-between">
          <span>Notifications</span>
          {unread ? (
            <button
              type="button"
              onClick={() => void readAll()}
              className="text-13 font-normal text-primary hover:underline"
            >
              Mark all read
            </button>
          ) : null}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {list.isPending ? (
          <p className="px-2 py-3 text-13 text-text-muted">Loading…</p>
        ) : list.isError ? (
          <p className="px-2 py-3 text-13 text-danger">Notifications didn&apos;t load.</p>
        ) : list.data.notifications.length === 0 ? (
          <p className="px-2 py-3 text-13 text-text-muted">
            Nothing yet. New leads and due tasks appear here.
          </p>
        ) : (
          list.data.notifications.map((n) => (
            <DropdownMenuItem
              key={n.id}
              onSelect={() => void open(n.id, n.link)}
              className="flex flex-col items-start gap-0.5 py-2"
            >
              <span
                className={cn("text-sm", n.readAt ? "text-text-muted" : "font-medium text-text")}
              >
                {n.readAt ? null : <span className="sr-only">Unread: </span>}
                {n.title}
              </span>
              {n.body ? <span className="text-13 text-text-muted">{n.body}</span> : null}
              <span className="text-xs text-text-muted">{formatDateTime(n.createdAt)}</span>
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
