import { afterEach, expect, it, vi } from "vitest";
import { createGuestDirectory } from "../src/modules/invites/entra.js";
import { testEnv } from "./helpers.js";

afterEach(() => vi.unstubAllGlobals());

it("does not provision a real guest while using the outbox", async () => {
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);
  const directory = createGuestDirectory(testEnv());
  await expect(
    directory.invite("guest@partner.example", "https://crm.example/invite/"),
  ).rejects.toThrow("Graph mail transport");
  expect(fetchMock).not.toHaveBeenCalled();
});

it("uses the tenant's app token and suppresses the Microsoft invitation email", async () => {
  const env = testEnv({ MAIL_TRANSPORT: "graph" });
  const objectId = "33333333-3333-4333-8333-333333333333";
  const redemptionUrl = "https://login.microsoftonline.com/redeem";
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ access_token: "synthetic-token", expires_in: 3600 }))
    .mockResolvedValueOnce(
      Response.json(
        {
          invitedUser: { id: objectId },
          inviteRedeemUrl: redemptionUrl,
        },
        { status: 201 },
      ),
    );
  vi.stubGlobal("fetch", fetchMock);
  const directory = createGuestDirectory(env);
  const email = "guest@partner.example";
  const returnUrl = "https://crm.example/invite/?token=synthetic";
  await expect(directory.invite(email, returnUrl)).resolves.toEqual({ objectId, redemptionUrl });
  const [tokenRequest, invitation] = fetchMock.mock.calls;
  expect(tokenRequest?.[0]).toBe(
    `https://login.microsoftonline.com/${env.MS_TENANT_ID}/oauth2/v2.0/token`,
  );
  expect((tokenRequest?.[1]?.body as URLSearchParams).get("grant_type")).toBe("client_credentials");
  expect(invitation?.[0]).toBe("https://graph.microsoft.com/v1.0/invitations");
  expect(JSON.parse(invitation?.[1]?.body as string)).toEqual({
    invitedUserEmailAddress: email,
    invitedUserType: "Guest",
    inviteRedirectUrl: returnUrl,
    sendInvitationMessage: false,
  });
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(directory.invite(email, returnUrl)).rejects.toThrow("status 403");
});
