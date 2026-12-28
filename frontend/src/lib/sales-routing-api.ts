"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "./api";

export type RoutingMode = "one_person" | "round_robin" | "unassigned";
export type RoutingUser = { id: string; name: string; onDuty: boolean };
export type RoutingLine = {
  id: string;
  name: string;
  active: boolean;
  mode: RoutingMode;
  userIds: string[];
  firstResponseHours: number;
  warnings: string[];
};
export type SalesRoutingResponse = { users: RoutingUser[]; lines: RoutingLine[] };
export const salesRoutingKey = ["settings", "sales-routing"] as const;
export const useSalesRouting = () =>
  useQuery({
    queryKey: salesRoutingKey,
    queryFn: () => api<SalesRoutingResponse>("/api/settings/sales-routing"),
  });
export const saveSalesRouting = (line: RoutingLine) =>
  api(`/api/settings/sales-routing/${line.id}`, {
    method: "PUT",
    body: {
      mode: line.mode,
      userIds: line.userIds,
      firstResponseHours: line.firstResponseHours,
    },
  });
