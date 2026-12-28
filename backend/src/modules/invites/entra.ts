import { z } from "zod";
import type { Env } from "../../config/env.js";
import { createGraphClient } from "../../lib/mailer.js";

export type GuestDirectory = {
  invite(email: string, returnUrl: string): Promise<{ objectId: string; redemptionUrl: string }>;
};

const graphInvitation = z.object({
  invitedUser: z.object({ id: z.uuid() }),
  inviteRedeemUrl: z.url({ protocol: /^https$/ }),
});

export function createGuestDirectory(env: Env): GuestDirectory {
  const post = createGraphClient(env);
  return {
    async invite(email, returnUrl) {
      if (env.MAIL_TRANSPORT !== "graph")
        throw new Error("Guest invitations require the Graph mail transport");
      const res = await post("/invitations", {
        invitedUserEmailAddress: email,
        invitedUserType: "Guest",
        inviteRedirectUrl: returnUrl,
        sendInvitationMessage: false,
      });
      if (res.status !== 201) throw new Error(`Graph invitation failed with status ${res.status}`);
      const data = graphInvitation.safeParse(await res.json());
      if (!data.success) throw new Error("Microsoft returned an invalid guest invitation");
      return {
        objectId: data.data.invitedUser.id.toLowerCase(),
        redemptionUrl: data.data.inviteRedeemUrl,
      };
    },
  };
}
