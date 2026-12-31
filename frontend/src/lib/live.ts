"use client";

import { toast } from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { API_URL } from "./api";
import { crmKeys } from "./crm-api";

/**
 * Live updates over SSE (MASTER-PLAN §14). The stream only says what changed; the matching lists
 * are refetched. EventSource reconnects by itself after a dropped connection.
 */
export function useLiveUpdates(enabled: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled || typeof EventSource === "undefined") return;
    const source = new EventSource(`${API_URL}/api/events`, { withCredentials: true });
    const onNotification = (e: MessageEvent<string>) => {
      void qc.invalidateQueries({ queryKey: crmKeys.notifications });
      void qc.invalidateQueries({ queryKey: crmKeys.home });
      void qc.invalidateQueries({ queryKey: ["leads"] });
      try {
        const data = JSON.parse(e.data) as { title?: string };
        if (data.title) toast(data.title);
      } catch {
        // A malformed event only skips the toast.
      }
    };
    const onLead = () => {
      void qc.invalidateQueries({ queryKey: ["leads"] });
      void qc.invalidateQueries({ queryKey: crmKeys.home });
    };
    const onTask = () => {
      void qc.invalidateQueries({ queryKey: ["tasks"] });
      void qc.invalidateQueries({ queryKey: crmKeys.home });
    };
    source.addEventListener("notification", onNotification);
    source.addEventListener("lead.changed", onLead);
    source.addEventListener("task.changed", onTask);
    // The inbox list and the open thread refetch; the CRM never trusts event data for content.
    const onConversation = () => void qc.invalidateQueries({ queryKey: ["inbox"] });
    source.addEventListener("conversation.changed", onConversation);
    return () => {
      source.close();
    };
  }, [enabled, qc]);
}
