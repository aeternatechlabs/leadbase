import { z } from "zod";
import type { Env } from "../../config/env.js";

const memberProfile = z.object({
  id: z.string(),
  userType: z.string(),
  mail: z.string().nullish(),
  userPrincipalName: z.string(),
});

/** Confirms directory membership before a Microsoft identity is first linked to an employee. */
export async function isDirectoryMember(
  env: Env,
  accessToken: string,
  objectId: string,
  email: string,
): Promise<boolean> {
  const graph =
    env.MS_AUTHORITY === "https://login.microsoftonline.com"
      ? "https://graph.microsoft.com/v1.0"
      : `${env.MS_AUTHORITY}/graph/v1.0`;
  const url = new URL(`${graph}/me`);
  url.searchParams.set("$select", "id,userType,mail,userPrincipalName");
  try {
    const res = await fetch(url, {
      headers: { authorization: `Bearer ${accessToken}` },
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return false;
    const result = memberProfile.safeParse(await res.json());
    if (!result.success) return false;
    const { id, userType, mail, userPrincipalName } = result.data;
    return (
      id.toLowerCase() === objectId &&
      userType === "Member" &&
      [mail, userPrincipalName].some((address) => address?.toLowerCase() === email)
    );
  } catch {
    return false;
  }
}
