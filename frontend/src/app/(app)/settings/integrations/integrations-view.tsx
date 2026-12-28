"use client";

import { Badge, Button, SettingsCard, SettingsRow, cn, toast } from "@leadbase/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CircleAlert,
  CircleCheck,
  Loader2,
  MessageCircle,
  PhoneCall,
  PlugZap,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { waApi, waKeys } from "@/lib/whatsapp-api";

type ProviderKey = "meta" | "gemini" | "sarvam" | "vobiz" | "plivo" | "r2";

const providers: { key: ProviderKey; name: string; what: string; icon: LucideIcon }[] = [
  {
    key: "meta",
    name: "Meta WhatsApp",
    what: "Sends and receives WhatsApp messages and templates.",
    icon: MessageCircle,
  },
  {
    key: "gemini",
    name: "Google Gemini",
    what: "Writes the AI receptionist's replies (paid tier).",
    icon: Sparkles,
  },
  {
    key: "sarvam",
    name: "Sarvam Voice Agents",
    what: "Places AI callback calls and returns outcomes, recordings and transcripts.",
    icon: PhoneCall,
  },
  {
    key: "vobiz",
    name: "Vobiz",
    what: "Team dialer: rings the agent, then the customer from the company number, and records calls.",
    icon: PhoneCall,
  },
  {
    key: "plivo",
    name: "Plivo",
    what: "Human calling provider. Select Vobiz or Plivo for new outbound calls in Settings → Calls.",
    icon: PhoneCall,
  },
  {
    key: "r2",
    name: "Cloudflare R2",
    what: "Stores WhatsApp media, call recordings and transcripts in the private leadbase-files bucket.",
    icon: PlugZap,
  },
];

type Result = { ok: boolean; detail: string; ms: number };

/** Settings → Integrations (§13): status and a live test. Keys live in the server env and are never shown. */
export function IntegrationsView() {
  const queryClient = useQueryClient();
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: waKeys.integrations,
    queryFn: waApi.integrations,
  });
  const [results, setResults] = useState<Partial<Record<ProviderKey, Result>>>({});
  const [running, setRunning] = useState<string | null>(null);

  async function test(key: ProviderKey) {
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

  async function resumeMeta() {
    setRunning("meta-resume");
    try {
      await waApi.resumeMeta();
      await queryClient.invalidateQueries({ queryKey: waKeys.integrations });
      toast.success("Automatic WhatsApp sends resumed");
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
      <div className="max-w-3xl">
        <SettingsCard
          title="Providers"
          description="Keys live on the server and are never shown. “Keys set” only means the keys are present; it does not prove the provider works. Each test performs the provider's documented check; Plivo is read-only."
        >
          {isPending ? (
            <div className="px-5 py-4">
              <ListSkeleton label="Loading integrations" rows={4} />
            </div>
          ) : isError ? (
            <div className="px-5 py-4">
              <ListError error={error} onRetry={() => void refetch()} />
            </div>
          ) : (
            providers.map((p) => {
              const configured = data.configured[p.key];
              const r = results[p.key];
              return (
                <SettingsRow
                  key={p.key}
                  label={
                    <span className="flex items-center gap-2.5">
                      <span
                        aria-hidden
                        className={cn(
                          "flex size-8 items-center justify-center rounded-input border",
                          configured
                            ? "border-success-border bg-success-tint text-success"
                            : "border-border bg-subtle text-text-muted",
                        )}
                      >
                        <p.icon className="size-4" />
                      </span>
                      {p.name}
                    </span>
                  }
                  description={
                    <>
                      {p.what}
                      {p.key === "meta" && data.metaState ? (
                        <span className="mt-1 block text-13 text-text-muted">
                          {data.metaState.status}
                          {data.metaState.qualityRating
                            ? ` · Quality ${data.metaState.qualityRating}`
                            : ""}
                          {data.metaState.messagingLimit
                            ? ` · Limit ${data.metaState.messagingLimit}`
                            : ""}
                          {data.metaState.pauseReason ? ` · ${data.metaState.pauseReason}` : ""}
                        </span>
                      ) : null}
                      {r ? (
                        <span
                          role="status"
                          className={cn(
                            "mt-1 block font-medium",
                            r.ok ? "text-success" : "text-danger",
                          )}
                        >
                          {r.ok ? "Working" : "Failed"}: {r.detail} ({String(r.ms)} ms)
                        </span>
                      ) : null}
                    </>
                  }
                >
                  <div className="flex items-center gap-2">
                    {configured ? (
                      <Badge tone="info">
                        <CircleCheck aria-hidden />
                        Keys set
                      </Badge>
                    ) : (
                      <Badge tone="warning">
                        <CircleAlert aria-hidden />
                        Not configured
                      </Badge>
                    )}
                    {p.key === "meta" && data.metaState?.automaticPaused ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void resumeMeta()}
                        disabled={running !== null}
                      >
                        {running === "meta-resume" ? (
                          <Loader2 aria-hidden className="animate-spin" />
                        ) : null}
                        Resume automatic sends
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => void test(p.key)}
                      disabled={running !== null}
                      aria-label={`Test ${p.name}`}
                    >
                      {running === p.key ? <Loader2 aria-hidden className="animate-spin" /> : null}
                      Test
                    </Button>
                  </div>
                </SettingsRow>
              );
            })
          )}
        </SettingsCard>
      </div>
    </>
  );
}
