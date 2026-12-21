import { validateV3Signature } from "plivo";

/** Plivo V3 verifies the exact externally configured URL and decoded POST fields. */
export function verifyPlivoV3Signature(input: {
  method: string;
  url: string;
  nonce?: string;
  signature?: string;
  authToken: string;
  params: Record<string, string>;
}): boolean {
  const { method, url, nonce, signature, authToken, params } = input;
  if (
    method.toUpperCase() !== "POST" ||
    !nonce ||
    !signature ||
    !authToken ||
    nonce.length > 256 ||
    signature.length > 4096
  )
    return false;

  // Plivo can send one signature per active token. During rotation any valid signature passes.
  return signature
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .some((candidate) => {
      try {
        return validateV3Signature("POST", url, nonce, authToken, candidate, params);
      } catch {
        return false;
      }
    });
}
