// Apify (MASTER-PLAN §2, §11.5): the Google Maps Scraper actor, started with a per-run charge cap
// and an ad-hoc webhook. The webhook body is never trusted; the worker fetches the run and its
// dataset with APIFY_TOKEN. Plain fetch, as §5 allows.

const API = "https://api.apify.com/v2";

export type ApifyRunState = {
  finishedAt?: string;
  build?: string;
  id: string;
  /** READY | RUNNING | SUCCEEDED | FAILED | ABORTING | ABORTED | TIMING-OUT | TIMED-OUT */
  status: string;
  datasetId: string | null;
  /** What Apify charged for the run, in USD, once known */
  usageTotalUsd: number | null;
};

/** One Google Maps place as the actor returns it (only the fields Leadbase reads). */
export type ApifyPlace = {
  emails?: string[];
  placeId?: string | null;
  title?: string | null;
  categoryName?: string | null;
  categories?: string[] | null;
  phone?: string | null;
  phoneUnformatted?: string | null;
  website?: string | null;
  address?: string | null;
  state?: string | null;
  region?: string | null;
  country?: string | null;
  countryCode?: string | null;
  neighborhood?: string | null;
  postalCode?: string | null;
  city?: string | null;
  totalScore?: number | null;
  reviewsCount?: number | null;
  url?: string | null;
  permanentlyClosed?: boolean | null;
  temporarilyClosed?: boolean | null;
};

export type ApifyClient = {
  /** Validate input without starting a paid run. */
  validateInput?(actor: string, input: Record<string, unknown>): Promise<void>;
  inputIndustries?(actor: string): Promise<string[]>;
  /** Starts an actor run. Throws with Apify's error type when Apify refuses it. */
  startRun(input: {
    actor: string;
    input: Record<string, unknown>;
    maxTotalChargeUsd: number;
    webhookUrl: string;
  }): Promise<ApifyRunState>;
  getRun(runId: string): Promise<ApifyRunState>;
  deleteDataset?(id: string): Promise<void>;
  datasetItems(datasetId: string, limit: number, offset?: number): Promise<unknown[]>;
  /** Cheap authenticated read, for Settings → Integrations and the input check. */
  me(): Promise<{
    username: string;
    plan: string;
    accountId?: string;
    monthlyUsageCreditsUsd?: number;
  }>;
  /**
   * The account's real usage in its current billing cycle (GET /v2/users/me/limits), which
   * includes runs started outside Leadbase or from another server on the same account.
   */
  limits(): Promise<ApifyLimits>;
};

export type ApifyLimits = {
  cycleStart: string;
  cycleEnd: string;
  usedUsd: number;
  /** The account's own monthly hard limit, set in Apify */
  maxUsd: number;
};

export class ApifyError extends Error {
  constructor(
    readonly status: number,
    readonly type: string,
    message: string,
  ) {
    super(message);
    this.name = "ApifyError";
  }
}

/** Some actors finish successfully while returning a diagnostic instead of leads. */
export class ApifyOutputError extends Error {
  constructor(message: string) {
    super(apifyErrorMessage(new Error(message)));
    this.name = "ApifyOutputError";
  }
}

export function apifyErrorMessage(error: unknown): string {
  const detail = error instanceof Error ? error.message : "Unknown provider error";
  const cause =
    error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined;
  const code =
    typeof cause?.code === "string" && /^[A-Z_0-9]+$/.test(cause.code) ? ` (${cause.code})` : "";
  return `${error instanceof ApifyError ? `${error.type}: ` : ""}${detail}${code}`
    .replace(/apify_api_[\w-]+/gi, "[redacted]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, "[number redacted]")
    .replace(/[^\s@]+@[^\s@]+/g, "[email redacted]")
    .replace(/https?:\/\/[^\s"<>]+/gi, "[URL redacted]")
    .slice(0, 500);
}

function runState(data: Record<string, unknown>): ApifyRunState {
  return {
    ...(typeof data.finishedAt === "string" && Number.isFinite(Date.parse(data.finishedAt))
      ? { finishedAt: new Date(data.finishedAt).toISOString() }
      : {}),
    build: typeof data.buildId === "string" ? data.buildId : undefined,
    id: typeof data.id === "string" ? data.id : "",
    status: typeof data.status === "string" ? data.status : "",
    datasetId: typeof data.defaultDatasetId === "string" ? data.defaultDatasetId : null,
    usageTotalUsd: typeof data.usageTotalUsd === "number" ? data.usageTotalUsd : null,
  };
}

export function createApifyClient(token: string): ApifyClient {
  async function call(path: string, init: RequestInit = {}): Promise<unknown> {
    const res = await fetch(`${API}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    if (!res.ok) {
      let type = "error";
      let message = text.slice(0, 200);
      try {
        const body = JSON.parse(text) as { error?: { type?: string; message?: string } };
        type = body.error?.type ?? type;
        message = body.error?.message ?? message;
      } catch {
        // Not JSON; keep the text.
      }
      throw new ApifyError(res.status, type, `Apify ${String(res.status)}: ${message}`);
    }
    return text ? (JSON.parse(text) as unknown) : null;
  }

  return {
    async validateInput(actor, input) {
      await call(`/actors/${actor.replace("/", "~")}/validate-input`, {
        method: "POST",
        body: JSON.stringify(input),
      });
    },
    async inputIndustries(actor) {
      const result = (await call(`/acts/${actor.replace("/", "~")}/builds/default`)) as {
        data: { inputSchema?: string };
      };
      const schema = JSON.parse(result.data.inputSchema ?? "{}") as {
        properties?: Record<string, { items?: { enum?: unknown[] } }>;
      };
      return (
        schema.properties?.company_industry?.items?.enum ??
        schema.properties?.industries?.items?.enum ??
        []
      ).filter((value): value is string => typeof value === "string");
    },
    async startRun({ actor, input, maxTotalChargeUsd, webhookUrl }) {
      // An ad-hoc webhook for this run only: base64 JSON in the `webhooks` query parameter.
      const webhooks = Buffer.from(
        JSON.stringify([
          {
            eventTypes: [
              "ACTOR.RUN.SUCCEEDED",
              "ACTOR.RUN.FAILED",
              "ACTOR.RUN.ABORTED",
              "ACTOR.RUN.TIMED_OUT",
            ],
            requestUrl: webhookUrl,
          },
        ]),
      ).toString("base64");
      const qs = new URLSearchParams({
        maxTotalChargeUsd: maxTotalChargeUsd.toFixed(2),
        webhooks,
      });
      const res = (await call(`/acts/${actor.replace("/", "~")}/runs?${qs.toString()}`, {
        method: "POST",
        body: JSON.stringify(input),
      })) as { data: Record<string, unknown> };
      return runState(res.data);
    },

    async getRun(runId) {
      const res = (await call(`/actor-runs/${encodeURIComponent(runId)}`)) as {
        data: Record<string, unknown>;
      };
      return runState(res.data);
    },

    async deleteDataset(id) {
      await call(`/datasets/${encodeURIComponent(id)}`, { method: "DELETE" });
    },
    async datasetItems(datasetId, limit, offset = 0) {
      const res = await call(
        `/datasets/${encodeURIComponent(datasetId)}/items?offset=${String(offset)}&clean=true&format=json&limit=${String(limit)}`,
      );
      if (!Array.isArray(res)) throw Error("Invalid dataset");
      return res as unknown[];
    },

    async me() {
      const res = (await call("/users/me")) as {
        data: {
          id?: string;
          username?: string;
          plan?: { id?: string; monthlyUsageCreditsUsd?: number };
        };
      };
      return {
        username: res.data.username ?? "",
        plan: res.data.plan?.id ?? "",
        accountId: res.data.id,
        monthlyUsageCreditsUsd: res.data.plan?.monthlyUsageCreditsUsd,
      };
    },

    async limits() {
      const res = (await call("/users/me/limits")) as {
        data: {
          monthlyUsageCycle?: { startAt?: string; endAt?: string };
          limits?: { maxMonthlyUsageUsd?: number };
          current?: { monthlyUsageUsd?: number };
        };
      };
      return {
        cycleStart: res.data.monthlyUsageCycle?.startAt ?? "",
        cycleEnd: res.data.monthlyUsageCycle?.endAt ?? "",
        usedUsd: res.data.current?.monthlyUsageUsd ?? 0,
        maxUsd: res.data.limits?.maxMonthlyUsageUsd ?? 0,
      };
    },
  };
}
