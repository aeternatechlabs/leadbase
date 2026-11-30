"use client";

import { Badge, Button } from "@leadbase/ui";
import { useQuery } from "@tanstack/react-query";
import { CircleAlert, CircleCheck, Loader2, PlugZap } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { waApi, waKeys } from "@/lib/whatsapp-api";

const providers = [
  {
    key: "meta",
    name: "Meta WhatsApp",
    what: "Sends and receives WhatsApp messages and templates.",
  },
  {
    key: "gemini",
    name: "Google Gemini",
    what: "Writes the AI receptionist's replies (paid tier).",
  },
  {
    key: "sarvam",
    name: "Sarvam Voice Agents",
    what: "Places AI callback calls and returns outcomes, recordings and transcripts.",
  },
  {
    key: "vobiz",
    name: "Vobiz",
    what: "Team dialer: rings the agent, then the customer from the company number, and records calls.",
  },
  {
    key: "r2",
    name: "Cloudflare R2",
    what: "Stores WhatsApp media, call recordings and transcripts in the private leadbase-files bucket.",
  },
] as const;

type Result = { ok: boolean; detail: string; ms: number };

/** Settings → Integrations (§13): status and a live test. Keys live in the server env and are never shown. */
export function IntegrationsView() {
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: waKeys.integrations,
    queryFn: waApi.integrations,
  });
  const [results, setResults] = useState<
    Partial<Record<(typeof providers)[number]["key"], Result>>
  >({});
  const [running, setRunning] = useState<string | null>(null);

  async function test(key: (typeof providers)[number]["key"]) {
    setRunning(key);
    try {
      const r = await waApi.testIntegration(key);
      setResults((prev) => ({ ...prev, [key]: r }));
    } catch (err) {
      toastError(err);
    } finally {
      setRunning(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Integrations"
        description="Each provider's keys are set in the server's .env file. They are never shown here."
      />
      {isPending ? (
        <ListSkeleton label="Loading integrations" />
      ) : isError ? (
        <ListError error={error} onRetry={() => void refetch()} />
      ) : (
        <ul className="flex max-w-3xl flex-col gap-3">
          {providers.map((p) => {
            const configured = data.configured[p.key];
            const r = results[p.key];
            return (
              <li
                key={p.key}
                className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-surface p-4"
              >
                <div className="flex items-start gap-3">
                  <PlugZap aria-hidden className="mt-0.5 size-5 text-text-muted" />
                  <div>
                    <p className="font-semibold text-text">{p.name}</p>
                    <p className="text-13 text-text-muted">{p.what}</p>
                    {r ? (
                      <p
                        className={`mt-1 text-13 ${r.ok ? "text-success" : "text-danger"}`}
                        role="status"
                      >
                        {r.ok ? "Working" : "Failed"}: {r.detail} ({r.ms} ms)
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {configured ? (
                    <Badge tone="success">
                      <CircleCheck aria-hidden />
                      Keys set
                    </Badge>
                  ) : (
                    <Badge tone="warning">
                      <CircleAlert aria-hidden />
                      Not configured
                    </Badge>
                  )}
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => void test(p.key)}
                    disabled={running !== null}
                  >
                    {running === p.key ? <Loader2 aria-hidden className="animate-spin" /> : null}
                    Test
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
