// Prints a fresh VAPID key pair for phone notifications, as the one command
// that stores it in Supabase. Run once:  node scripts/make-vapid-keys.mjs
// The private key only ever appears in your own terminal: paste the printed
// command straight into it, and never commit or share the key.
import { webcrypto } from "node:crypto";

const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const publicKey = b64url(new Uint8Array(await webcrypto.subtle.exportKey("raw", pair.publicKey)));
const { d: privateKey } = await webcrypto.subtle.exportKey("jwk", pair.privateKey);

console.log(`supabase secrets set VAPID_PUBLIC_KEY=${publicKey} VAPID_PRIVATE_KEY=${privateKey} VAPID_SUBJECT=mailto:support@invoiceprepper.com`);
