/*
  webPush.ts: sends a phone notification (Web Push) using only the Web Crypto
  API, no npm libraries.

    - The message is encrypted for the phone (RFC 8291, "aes128gcm" content
      coding, RFC 8188), so only that phone can read it.
    - The request is signed with the app's VAPID key (RFC 8292), so Apple's,
      Google's and Mozilla's push services accept it.

  Ported from the Pitch In app's worker/push.ts, where it runs in production
  on Cloudflare. The only changes: plain Uint8Array types (the Supabase Edge
  Runtime's TypeScript may predate Uint8Array<ArrayBuffer>), the standard ECDH
  parameter name, and a smaller message shape for InvoicePrepper.

  Sending is free: the push services belong to Apple, Google and Mozilla, and
  this code makes one HTTPS request per phone.

  Secrets (supabase secrets set ...):
    VAPID_PUBLIC_KEY   65-byte uncompressed P-256 public key, base64url
    VAPID_PRIVATE_KEY  32-byte private scalar, base64url (the JWK "d")
    VAPID_SUBJECT      mailto:support@invoiceprepper.com
  scripts/make-vapid-keys.mjs prints a fresh pair.
*/

export interface PushSubscriptionJSON { endpoint: string; keys: { p256dh: string; auth: string } }
export interface Vapid { publicKey: string; privateKey: string; subject: string }

// What the service worker (frontend/public/push-sw.js) reads from a push.
export interface PushMessage {
  title: string;
  body: string;
  url: string;  // opened when the notification is tapped, relative to the app
  tag: string;  // a newer notification with the same tag replaces the older one
}

const enc = new TextEncoder();

export function b64urlToBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToB64url(b: Uint8Array | ArrayBuffer): string {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = "";
  for (const x of u) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", key as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data as BufferSource));
}

// The VAPID key pair as a Web Crypto signing key.
async function signingKey(v: Vapid): Promise<CryptoKey> {
  const pub = b64urlToBytes(v.publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error("VAPID_PUBLIC_KEY must be a 65-byte uncompressed P-256 key (base64url).");
  return crypto.subtle.importKey("jwk", {
    kty: "EC", crv: "P-256", d: v.privateKey, x: bytesToB64url(pub.slice(1, 33)), y: bytesToB64url(pub.slice(33, 65)), ext: true,
  }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

// A signed VAPID token for one push service (its origin), valid for 12 hours.
export async function vapidToken(endpoint: string, v: Vapid, now = Date.now()): Promise<string> {
  const header = bytesToB64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = bytesToB64url(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: v.subject })));
  const unsigned = `${header}.${claims}`;
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await signingKey(v), enc.encode(unsigned));
  return `${unsigned}.${bytesToB64url(sig)}`;
}

// Encrypts `payload` for one subscription (RFC 8291). Returns the request body.
export async function encrypt(sub: PushSubscriptionJSON, payload: Uint8Array, salt: Uint8Array = crypto.getRandomValues(new Uint8Array(16))): Promise<Uint8Array> {
  const uaPublic = b64urlToBytes(sub.keys.p256dh);
  const authSecret = b64urlToBytes(sub.keys.auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error("Bad subscription keys.");

  // A fresh key pair for this message; the shared secret comes from it and the phone's key.
  const local = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", local.publicKey) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey("raw", uaPublic as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, local.privateKey, 256));

  // RFC 8291 section 3.4: IKM = HKDF(auth_secret, ecdh_secret, "WebPush: info" || 0 || ua_public || as_public, 32)
  const prkKey = await hmac(authSecret, ecdhSecret);
  const ikm = (await hmac(prkKey, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic, new Uint8Array([1])))).slice(0, 32);
  // RFC 8188 section 2.2: content encryption key and nonce from the salt.
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);

  // One record: the payload, then the 0x02 delimiter that marks the last record.
  const key = await crypto.subtle.importKey("raw", cek as BufferSource, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce as BufferSource }, key, concat(payload, new Uint8Array([2])) as BufferSource));

  // Header: salt (16) | record size (4, big-endian) | key id length (1) | key id (the sender's public key).
  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, cipher);
}

// Sends one notification. Returns the push service's status: 201 means
// accepted; 404 or 410 means the phone unsubscribed, so the caller deletes it.
export async function sendPush(sub: PushSubscriptionJSON, msg: PushMessage, v: Vapid, fetcher: typeof fetch = fetch): Promise<number> {
  const body = await encrypt(sub, enc.encode(JSON.stringify(msg)));
  const res = await fetcher(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: `vapid t=${await vapidToken(sub.endpoint, v)}, k=${v.publicKey}`,
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: "86400",
      Urgency: "normal",
    },
    body: body as BodyInit,
  });
  return res.status;
}

// The push services real browsers use: Chrome, Edge, Samsung and other
// Chromium browsers (Google), Edge on Windows (Microsoft), Firefox (Mozilla)
// and Safari on iPhone and Mac (Apple). An address on any other host is
// refused, so a signed-in user can't make the server post to a URL they
// made up.
const PUSH_HOSTS = ["fcm.googleapis.com", "android.googleapis.com", "web.push.apple.com"];
const PUSH_HOST_ENDINGS = [".push.services.mozilla.com", ".notify.windows.com", ".push.apple.com"];

export function isPushServiceUrl(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "") return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.includes(host) || PUSH_HOST_ENDINGS.some((end) => host.endsWith(end));
}

// A subscription as a browser makes it. Push services are always HTTPS.
export function isSubscription(v: unknown): v is PushSubscriptionJSON {
  const s = v as PushSubscriptionJSON | null;
  return !!s && typeof s.endpoint === "string" && /^https:\/\/[^\s]+$/.test(s.endpoint) && s.endpoint.length < 1000
    && isPushServiceUrl(s.endpoint)
    && !!s.keys && typeof s.keys.p256dh === "string" && typeof s.keys.auth === "string"
    && s.keys.p256dh.length < 200 && s.keys.auth.length < 100;
}

// The app's VAPID keys from the secrets, or null when push is not set up yet.
export function vapidFromEnv(get: (name: string) => string | undefined): Vapid | null {
  const publicKey = get("VAPID_PUBLIC_KEY")?.trim();
  const privateKey = get("VAPID_PRIVATE_KEY")?.trim();
  const subject = get("VAPID_SUBJECT")?.trim() || "mailto:support@invoiceprepper.com";
  return publicKey && privateKey ? { publicKey, privateKey, subject } : null;
}
