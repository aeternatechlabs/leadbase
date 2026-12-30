import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

/**
 * Local stand-in for Microsoft Entra ID, used by integration and Playwright tests only.
 * Implements the authorize, token and JWKS endpoints that Better Auth calls for the
 * authorization-code flow. Production refuses any MS_AUTHORITY other than Microsoft's.
 */
export type MockIdentity = {
  email: string;
  name: string;
  tid: string;
  oid?: string;
  userType?: "Member" | "Guest";
  noMailbox?: boolean;
};

export type MockIdp = {
  url: string;
  /** Identity returned for the next authorize request, skipping the form. */
  queue(identity: MockIdentity): void;
  provisionGuest(email: string, returnUrl: string): { objectId: string; redemptionUrl: string };
  close(): Promise<void>;
};

function readBody(req: IncomingMessage): Promise<URLSearchParams> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk: Buffer) => (data += chunk.toString()));
    req.on("end", () => {
      resolve(new URLSearchParams(data));
    });
    req.on("error", reject);
  });
}

const escapeAttr = (v: string) =>
  v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

const page = (redirect: URL, d: MockIdentity) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Mock Microsoft sign-in</title></head>
<body style="font-family:sans-serif;max-width:420px;margin:48px auto">
<main><h1>Mock Microsoft sign-in</h1>
<p>Test identity provider. Never used in production.</p>
<form method="post">
<input type="hidden" name="redirect" value="${escapeAttr(redirect.toString())}">
<p><label>Email <input name="email" value="${escapeAttr(d.email)}" required></label></p>
<p><label>Name <input name="name" value="${escapeAttr(d.name)}" required></label></p>
<p><label>Tenant ID <input name="tid" value="${escapeAttr(d.tid)}" required></label></p>
<button type="submit">Sign in</button>
</form></main></body></html>`;

export async function startMockIdp({
  port,
  clientId,
  tenantId,
}: {
  port: number;
  clientId: string;
  tenantId: string;
}): Promise<MockIdp> {
  const base = `http://127.0.0.1:${port}`;
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "mock-key", alg: "RS256", use: "sig" };
  const queued: MockIdentity[] = [];
  const codes = new Map<string, MockIdentity>();
  const guests = new Map<string, string>();
  const graphUsers = new Map<
    string,
    { id: string; userType: "Member" | "Guest"; mail: string | null; userPrincipalName: string }
  >();
  const redemptions = new Map<string, string>();

  function issueCode(redirect: URL, identity: MockIdentity, res: ServerResponse) {
    const code = randomBytes(16).toString("hex");
    codes.set(code, identity);
    redirect.searchParams.set("code", code);
    res.writeHead(302, { location: redirect.toString() }).end();
  }

  function json(res: ServerResponse, status: number, body: unknown) {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", base);
    if (url.pathname === "/redeem" && req.method === "GET") {
      const returnUrl = redemptions.get(url.searchParams.get("id") ?? "");
      if (returnUrl) {
        res.writeHead(302, { location: returnUrl }).end();
        return;
      }
    }
    if (url.pathname === "/graph/v1.0/me" && req.method === "GET") {
      const user = graphUsers.get((req.headers.authorization ?? "").replace(/^Bearer /, ""));
      json(res, user ? 200 : 401, user ?? {});
      return;
    }
    const action = url.pathname.split("/").filter(Boolean).slice(1).join("/"); // drop the tenant segment

    if (action === "oauth2/v2.0/authorize" && req.method === "GET") {
      const redirect = new URL(url.searchParams.get("redirect_uri") ?? "");
      redirect.searchParams.set("state", url.searchParams.get("state") ?? "");
      const next = queued.shift();
      if (next) {
        issueCode(redirect, next, res);
        return;
      }
      const hint = url.searchParams.get("login_hint") ?? "";
      res.writeHead(200, { "content-type": "text/html" });
      res.end(page(redirect, { email: hint, name: hint.split("@")[0] ?? "", tid: tenantId }));
      return;
    }

    if (action === "oauth2/v2.0/authorize" && req.method === "POST") {
      const form = await readBody(req);
      issueCode(
        new URL(form.get("redirect") ?? ""),
        {
          email: form.get("email") ?? "",
          name: form.get("name") ?? "",
          tid: form.get("tid") ?? tenantId,
        },
        res,
      );
      return;
    }

    if (action === "discovery/v2.0/keys") {
      json(res, 200, { keys: [jwk] });
      return;
    }

    if (action === "oauth2/v2.0/token" && req.method === "POST") {
      const form = await readBody(req);
      const code = form.get("code") ?? "";
      const identity = codes.get(code);
      if (!identity || form.get("client_id") !== clientId) {
        json(res, 400, { error: "invalid_grant" });
        return;
      }
      codes.delete(code);
      const oid =
        identity.oid ?? guests.get(identity.email.toLowerCase()) ?? `oid-${identity.email}`;
      const idToken = await new SignJWT({
        tid: identity.tid,
        oid,
        email: identity.noMailbox ? undefined : identity.email,
        preferred_username: identity.email,
        name: identity.name,
      })
        .setProtectedHeader({ alg: "RS256", kid: jwk.kid })
        .setIssuer(`${base}/${identity.tid}/v2.0`)
        .setAudience(clientId)
        .setSubject(oid)
        .setIssuedAt()
        .setExpirationTime("1h")
        .sign(privateKey);
      const accessToken = randomBytes(16).toString("hex");
      graphUsers.set(accessToken, {
        id: oid,
        userType:
          identity.userType ?? (guests.has(identity.email.toLowerCase()) ? "Guest" : "Member"),
        mail: identity.noMailbox ? null : identity.email,
        userPrincipalName: identity.email,
      });
      json(res, 200, {
        token_type: "Bearer",
        access_token: accessToken,
        id_token: idToken,
        expires_in: 3600,
        scope: "openid profile email User.Read",
      });
      return;
    }

    res.writeHead(404).end();
  }

  const server: Server = createServer((req, res) => {
    handle(req, res).catch(() => res.writeHead(500).end());
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  return {
    url: base,
    provisionGuest(email, returnUrl) {
      const key = email.toLowerCase();
      const objectId = guests.get(key) ?? randomUUID();
      const redemptionId = randomUUID();
      guests.set(key, objectId);
      redemptions.set(redemptionId, returnUrl);
      return { objectId, redemptionUrl: `${base}/redeem?id=${redemptionId}` };
    },
    queue: (identity) => queued.push(identity),
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => {
          resolve();
        });
      }),
  };
}
