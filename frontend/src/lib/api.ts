const configuredApiUrl = process.env.NEXT_PUBLIC_API_URL;
if (process.env.NODE_ENV === "production" && !configuredApiUrl) {
  throw new Error(
    "Set NEXT_PUBLIC_API_URL to the API origin before building the production frontend.",
  );
}

export const API_URL = (configuredApiUrl ?? "http://localhost:4000").replace(/\/$/, "");

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, string[] | undefined>,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type ErrorBody = {
  error?: { code?: string; message?: string; details?: Record<string, string[]> };
};

let csrfToken: Promise<string> | null = null;

function getCsrfToken(refresh = false): Promise<string> {
  if (refresh || !csrfToken) {
    csrfToken = fetch(`${API_URL}/api/csrf`, { credentials: "include" })
      .then((r) => r.json() as Promise<{ token: string }>)
      .then((b) => b.token)
      .catch((err: unknown) => {
        csrfToken = null;
        throw err;
      });
  }
  return csrfToken;
}

export type ApiOptions = { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown };

async function send(
  path: string,
  method: string,
  body: unknown,
  refreshCsrf: boolean,
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (method !== "GET") headers["x-csrf-token"] = await getCsrfToken(refreshCsrf);
  return fetch(`${API_URL}${path}`, {
    method,
    credentials: "include",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Calls the Leadbase API with the session cookie and, for writes, the CSRF header (MASTER-PLAN §4.2). */
export async function api<T>(path: string, { method = "GET", body }: ApiOptions = {}): Promise<T> {
  let res: Response;
  try {
    res = await send(path, method, body, false);
    if (res.status === 403 && method !== "GET") {
      const peek = (await res
        .clone()
        .json()
        .catch(() => null)) as ErrorBody | null;
      // The CSRF cookie can be missing after the browser clears cookies; fetch a new token once.
      if (peek?.error?.code === "csrf_failed") res = await send(path, method, body, true);
    }
  } catch {
    throw new ApiError(
      0,
      "network_error",
      "Can't reach Leadbase. Check your connection and try again.",
    );
  }
  if (res.status === 204) return undefined as T;
  const data = (await res.json().catch(() => null)) as (T & ErrorBody) | null;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      data?.error?.code ?? "internal_error",
      data?.error?.message ?? "Something went wrong. Please try again.",
      data?.error?.details,
    );
  }
  return data as T;
}

/** Better Auth endpoints under /api/auth. Better Auth checks the Origin header instead of a CSRF token. */
export async function authApi<T>(path: string, body: unknown = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api/auth${path}`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(
      0,
      "network_error",
      "Can't reach Leadbase. Check your connection and try again.",
    );
  }
  const data = (await res.json().catch(() => null)) as
    (T & { code?: string; message?: string }) | null;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      data?.code ?? "auth_error",
      data?.message ?? "Sign-in failed. Please try again.",
    );
  }
  return data as T;
}
