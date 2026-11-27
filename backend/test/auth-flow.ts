import type { Express } from "express";
import request from "supertest";
import type TestAgent from "supertest/lib/agent.js";
import type { MockIdentity, MockIdp } from "./mock-idp.js";

export const APP = "http://localhost:3000";
export type Agent = InstanceType<typeof TestAgent>;

export async function csrfToken(agent: Agent): Promise<string> {
  const res = await agent.get("/api/csrf");
  return (res.body as { token: string }).token;
}

/** A browser-like POST to our API: CRM origin plus CSRF header. */
export async function post(
  agent: Agent,
  path: string,
  body: object = {},
): Promise<request.Response> {
  const token = await csrfToken(agent);
  return agent.post(path).set("origin", APP).set("x-csrf-token", token).send(body);
}

export async function patch(
  agent: Agent,
  path: string,
  body: object = {},
): Promise<request.Response> {
  const token = await csrfToken(agent);
  return agent.patch(path).set("origin", APP).set("x-csrf-token", token).send(body);
}

export async function del(agent: Agent, path: string): Promise<request.Response> {
  const token = await csrfToken(agent);
  return agent.delete(path).set("origin", APP).set("x-csrf-token", token);
}

/**
 * Runs the full "Sign in with Microsoft" round trip against the mock identity provider.
 * Returns where Better Auth finally redirected the browser (the CRM home or the login page with ?error=).
 */
export async function signInWithMicrosoft(
  app: Express,
  idp: MockIdp,
  identity: MockIdentity,
  opts: { agent?: Agent; inviteToken?: string } = {},
): Promise<{ agent: Agent; redirect: URL }> {
  const agent = opts.agent ?? request.agent(app);
  if (opts.inviteToken) {
    const res = await post(agent, "/api/invites/accept", { token: opts.inviteToken });
    if (res.status !== 200)
      throw new Error(`invite accept failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  const start = await agent
    .post("/api/auth/sign-in/social")
    .set("origin", APP)
    .send({
      provider: "microsoft",
      callbackURL: `${APP}/home/`,
      errorCallbackURL: `${APP}/login/`,
      disableRedirect: true,
    });
  if (start.status !== 200)
    throw new Error(`sign-in start failed: ${start.status} ${JSON.stringify(start.body)}`);

  idp.queue(identity);
  const authorize = await fetch((start.body as { url: string }).url, { redirect: "manual" });
  const callback = new URL(authorize.headers.get("location") ?? "");
  const done = await agent.get(`${callback.pathname}${callback.search}`);
  if (!done.headers.location) {
    throw new Error(`callback did not redirect: ${done.status} ${done.text.slice(0, 300)}`);
  }
  return { agent, redirect: new URL(done.headers.location, APP) };
}
