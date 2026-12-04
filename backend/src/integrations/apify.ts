// Apify (MASTER-PLAN §2, §11.5): the Google Maps Scraper actor, started with a per-run charge cap
// and an ad-hoc webhook. The webhook body is never trusted; the worker fetches the run and its
// dataset with APIFY_TOKEN. Plain fetch, as §5 allows.

const API = "https://api.apify.com/v2";

export type ApifyRunState = {
  id: string;
  /** READY | RUNNING | SUCCEEDED | FAILED | ABORTING | ABORTED | TIMING-OUT | TIMED-OUT */
  status: string;
  datasetId: string | null;
  /** What Apify charged for the run, in USD, once known */
  usageTotalUsd: number | null;
};

/** One Google Maps place as the actor returns it (only the fields Leadbase reads). */
export type ApifyPlace = {
  placeId?: string | null;
  title?: string | null;
  categoryName?: string | null;
  categories?: string[] | null;
  phone?: string | null;
  phoneUnformatted?: string | null;
  website?: string | null;
  address?: string | null;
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
  /** Starts an actor run. Throws with Apify's error type when Apify refuses it. */
  startRun(input: {
    actor: string;
    input: Record<string, unknown>;
    maxTotalChargeUsd: number;
    webhookUrl: string;
  }): Promise<ApifyRunState>;
  getRun(runId: string): Promise<ApifyRunState>;
  datasetItems(datasetId: string, limit: number): Promise<ApifyPlace[]>;
  /** Cheap authenticated read, for Settings → Integrations and the input check. */
  me(): Promise<{ username: string; plan: string }>;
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

function runState(data: Record<string, unknown>): ApifyRunState {
  return {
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

    async datasetItems(datasetId, limit) {
      const res = await call(
        `/datasets/${encodeURIComponent(datasetId)}/items?clean=true&format=json&limit=${String(limit)}`,
      );
      return Array.isArray(res) ? (res as ApifyPlace[]) : [];
    },

    async me() {
      const res = (await call("/users/me")) as {
        data: { username?: string; plan?: { id?: string } };
      };
      return { username: res.data.username ?? "", plan: res.data.plan?.id ?? "" };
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
