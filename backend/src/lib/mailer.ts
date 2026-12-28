import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Env } from "../config/env.js";
import { randomToken } from "./crypto.js";

export type MailMessage = { to: string[]; subject: string; text: string; html: string };

export type Mailer = { send(message: MailMessage): Promise<void> };

const GRAPH = "https://graph.microsoft.com/v1.0";

/**
 * Makes Microsoft Graph requests using application credentials.
 */
export function createGraphClient(env: Env) {
  let cached: { token: string; expiresAt: number } | null = null;

  async function getToken(): Promise<string> {
    if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
    const res = await fetch(
      `https://login.microsoftonline.com/${env.MS_TENANT_ID}/oauth2/v2.0/token`,
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: env.MS_CLIENT_ID,
          client_secret: env.MS_CLIENT_SECRET,
          scope: "https://graph.microsoft.com/.default",
          grant_type: "client_credentials",
        }),
      },
    );
    if (!res.ok) throw new Error(`Microsoft token request failed with status ${res.status}`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    if (!body.access_token) throw new Error("Microsoft token response did not contain a token");
    cached = { token: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
    return cached.token;
  }

  return async (path: string, data: unknown) =>
    fetch(`${GRAPH}${path}`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
      headers: {
        authorization: `Bearer ${await getToken()}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(data),
    });
}

export function createGraphMailer(env: Env): Mailer {
  const post = createGraphClient(env);
  return {
    async send(message) {
      const res = await post(`/users/${encodeURIComponent(env.MAIL_SENDER)}/sendMail`, {
        message: {
          subject: message.subject,
          body: { contentType: "HTML", content: message.html },
          toRecipients: message.to.map((address) => ({ emailAddress: { address } })),
        },
        saveToSentItems: false,
      });
      if (res.status !== 202) throw new Error(`Graph sendMail failed with status ${res.status}`);
    },
  };
}

/** Writes each message as JSON to a folder. Used by tests and offline development. */
export function createOutboxMailer(dir: string, from: string): Mailer {
  return {
    async send(message) {
      await mkdir(dir, { recursive: true });
      const file = path.join(dir, `${Date.now()}-${randomToken(6)}.json`);
      await writeFile(file, JSON.stringify({ from, ...message }, null, 2));
    },
  };
}

export function createMailer(env: Env): Mailer {
  return env.MAIL_TRANSPORT === "graph"
    ? createGraphMailer(env)
    : createOutboxMailer(env.MAIL_OUTBOX_DIR, env.MAIL_SENDER);
}

const escapeMap: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => escapeMap[c] ?? c);
}

/** Minimal, accessible email layout in the Leadbase palette. */
export function renderEmail({
  heading,
  paragraphs,
  action,
}: {
  heading: string;
  paragraphs: string[];
  action?: { label: string; url: string };
}): string {
  const body = paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 16px;font-size:14px;line-height:22px;color:#1c1917">${escapeHtml(p)}</p>`,
    )
    .join("");
  const button = action
    ? `<p style="margin:24px 0"><a href="${escapeHtml(action.url)}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px">${escapeHtml(action.label)}</a></p>
       <p style="margin:0 0 16px;font-size:12px;line-height:18px;color:#57534e">If the button does not work, copy this link into your browser:<br>${escapeHtml(action.url)}</p>`
    : "";
  return `<!doctype html><html lang="en"><body style="margin:0;background:#fafaf7;font-family:'Segoe UI',Arial,sans-serif">
<div style="max-width:520px;margin:0 auto;padding:32px 24px">
<p style="margin:0 0 24px;font-family:Georgia,serif;font-size:20px;font-weight:600;color:#1c1917">Leadbase</p>
<div style="background:#ffffff;border:1px solid #e7e5e0;border-radius:10px;padding:24px">
<h1 style="margin:0 0 16px;font-size:18px;line-height:26px;color:#1c1917">${escapeHtml(heading)}</h1>
${body}${button}
</div>
<p style="margin:16px 0 0;font-size:12px;color:#57534e">Aeterna Tech Labs · This is an automated message from no-reply. Replies are not read.</p>
</div></body></html>`;
}
