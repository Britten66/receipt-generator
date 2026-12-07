// Authenticates calls from the database scheduler (pg_cron + pg_net, see
// migration 025). Those calls carry no user session, only a shared secret in
// the x-cron-secret header that matches the CRON_SECRET function secret.

export const CRON_SECRET_HEADER = "x-cron-secret";

// Constant-time comparison of the secret the caller sent with the real one.
//
// A plain === stops at the first character that differs, so response timing
// could leak how much of a guess was right. Hashing both values first gives
// two 32-byte digests, so the loop below always does the same amount of work
// and the timing says nothing about the secret, not even its length.
//
// Fails closed: a missing header or an unset CRON_SECRET never matches, so a
// forgotten secret locks the endpoint instead of opening it.
export async function cronSecretMatches(provided: string | null | undefined, expected: string | null | undefined): Promise<boolean> {
  if (!provided || !expected) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(provided)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}
