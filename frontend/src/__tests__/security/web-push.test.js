// @vitest-environment node
/*
  ══════════════════════════════════════════════════════════════════════════════
  SECURITY TEST: Phone notifications (Web Push)
  File: security/web-push.test.js
  ══════════════════════════════════════════════════════════════════════════════

  WHY THIS MATTERS (threat model):
  ─────────────────────────────────
  "Remind me to invoice" notifications carry a client's name through Apple's,
  Google's and Mozilla's push services. They must be readable by the person's
  phone only (RFC 8291 encryption), and the push services must be able to
  tell they really come from InvoicePrepper (RFC 8292 VAPID signature).
  supabase/functions/_shared/webPush.ts does both with Web Crypto alone. It is
  ported from the Pitch In app, where it runs in production.

  The phone side here is written independently with Node's own crypto
  (createECDH, HMAC, AES-128-GCM), following RFC 8291 step by step, so a
  mistake in the server's encryption cannot hide behind the same mistake in
  the check.

  WHAT WE VERIFY:
  ───────────────
  1. A phone decrypts exactly what the server encrypted
  2. Every message uses a fresh key and salt (two sends never look alike)
  3. Broken subscription keys are refused, not sent
  4. The VAPID token names the push service, expires in 12 hours, and its
     ES256 signature verifies against the public key
  5. sendPush posts the encrypted body with the right headers
  6. Only real HTTPS browser subscriptions are accepted
  7. Without the VAPID secrets, push counts as not set up
  ══════════════════════════════════════════════════════════════════════════════
*/

import { Buffer } from "node:buffer";
import { createDecipheriv, createECDH, createHmac, createPublicKey, verify, webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  b64urlToBytes,
  bytesToB64url,
  encrypt,
  isPushServiceUrl,
  isSubscription,
  sendPush,
  vapidFromEnv,
  vapidToken,
} from "../../../../supabase/functions/_shared/webPush.ts";

// A phone's push keys, the way a browser makes them.
function phone() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = webcrypto.getRandomValues(new Uint8Array(16));
  return {
    ecdh,
    auth: Buffer.from(auth),
    sub: { endpoint: "https://push.example.net/send/abc", keys: { p256dh: bytesToB64url(ecdh.getPublicKey()), auth: bytesToB64url(auth) } },
  };
}

const hmac = (key, data) => createHmac("sha256", key).update(data).digest();

// RFC 8291 decryption, as the phone does it.
function phoneDecrypts(body, ecdh, authSecret) {
  const buf = Buffer.from(body);
  const salt = buf.subarray(0, 16);
  const keyIdLength = buf[20];
  const serverPublic = buf.subarray(21, 21 + keyIdLength);
  const record = buf.subarray(21 + keyIdLength);

  const shared = ecdh.computeSecret(serverPublic);
  const prkKey = hmac(authSecret, shared);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), serverPublic, Buffer.from([1])])).subarray(0, 32);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from("Content-Encoding: aes128gcm\0"), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from("Content-Encoding: nonce\0"), Buffer.from([1])])).subarray(0, 12);

  const decipher = createDecipheriv("aes-128-gcm", cek, nonce, { authTagLength: 16 });
  decipher.setAuthTag(record.subarray(record.length - 16));
  const plain = Buffer.concat([decipher.update(record.subarray(0, record.length - 16)), decipher.final()]);
  // The last record ends with the 0x02 delimiter (after any zero padding).
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--;
  expect(plain[end]).toBe(2);
  return plain.subarray(0, end).toString("utf8");
}

async function vapidPair() {
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pub = new Uint8Array(await webcrypto.subtle.exportKey("raw", pair.publicKey));
  const jwk = await webcrypto.subtle.exportKey("jwk", pair.privateKey);
  return { publicKey: bytesToB64url(pub), privateKey: jwk.d, subject: "mailto:support@invoiceprepper.com", jwk };
}

describe("Security", () => {
  describe("Phone notifications: encryption (RFC 8291)", () => {
    it("the phone decrypts exactly what the server sent", async () => {
      const { ecdh, auth, sub } = phone();
      const text = JSON.stringify({ title: "Invoice Hartley Plumbing in 5 days", body: "It's due on Dec 17." });
      const body = await encrypt(sub, new TextEncoder().encode(text));
      expect(phoneDecrypts(body, ecdh, auth)).toBe(text);
    });

    it("uses a fresh key and salt for every message", async () => {
      const { sub } = phone();
      const payload = new Uint8Array([1, 2, 3]);
      const a = bytesToB64url(await encrypt(sub, payload));
      const b = bytesToB64url(await encrypt(sub, payload));
      expect(a).not.toBe(b);
    });

    it("refuses broken subscription keys instead of sending", async () => {
      await expect(encrypt({ endpoint: "https://x", keys: { p256dh: "AAAA", auth: "AAAA" } }, new Uint8Array([1]))).rejects.toThrow();
    });

    it("base64url round-trips bytes", () => {
      const bytes = webcrypto.getRandomValues(new Uint8Array(65));
      expect(Array.from(b64urlToBytes(bytesToB64url(bytes)))).toEqual(Array.from(bytes));
    });
  });

  describe("Phone notifications: sender signature (RFC 8292 VAPID)", () => {
    it("signs a 12-hour token for the push service that verifies with the public key", async () => {
      const v = await vapidPair();
      const token = await vapidToken("https://fcm.googleapis.com/fcm/send/xyz", v, 1_700_000_000_000);
      const [h, c, s] = token.split(".");
      const claims = JSON.parse(Buffer.from(c, "base64url").toString());
      expect(claims).toEqual({ aud: "https://fcm.googleapis.com", exp: 1_700_000_000 + 12 * 3600, sub: "mailto:support@invoiceprepper.com" });
      const key = createPublicKey({ key: { ...v.jwk, d: undefined }, format: "jwk" });
      expect(verify("sha256", Buffer.from(`${h}.${c}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url"))).toBe(true);
    });

    it("sendPush posts the encrypted message with the VAPID and encoding headers", async () => {
      const v = await vapidPair();
      const { ecdh, auth, sub } = phone();
      let seen = null;
      const message = { title: "Time to invoice Hartley Plumbing", body: "Today is the day.", url: "/?invoiceFor=abc", tag: "schedule-abc" };
      const status = await sendPush(sub, message, v, async (url, init) => {
        seen = { url, init };
        return new Response(null, { status: 201 });
      });
      expect(status).toBe(201);
      expect(seen.url).toBe(sub.endpoint);
      expect(seen.init.headers["Content-Encoding"]).toBe("aes128gcm");
      expect(seen.init.headers.TTL).toBe("86400");
      expect(seen.init.headers.Authorization).toMatch(new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${v.publicKey}$`));
      expect(JSON.parse(phoneDecrypts(seen.init.body, ecdh, auth))).toEqual(message);
    });

    it("reports a gone phone (410) so the caller can delete it", async () => {
      const v = await vapidPair();
      const { sub } = phone();
      const status = await sendPush(sub, { title: "t", body: "b", url: "/", tag: "t" }, v, async () => new Response(null, { status: 410 }));
      expect(status).toBe(410);
    });
  });

  describe("Phone notifications: what is accepted", () => {
    it("accepts only HTTPS browser subscriptions with keys", () => {
      expect(isSubscription({ endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "a", auth: "b" } })).toBe(true);
      expect(isSubscription({ endpoint: "http://evil.example/x", keys: { p256dh: "a", auth: "b" } })).toBe(false);
      expect(isSubscription({ endpoint: "javascript:alert(1)", keys: { p256dh: "a", auth: "b" } })).toBe(false);
      expect(isSubscription({ endpoint: `https://x/${"a".repeat(1000)}`, keys: { p256dh: "a", auth: "b" } })).toBe(false);
      expect(isSubscription({ endpoint: "https://x" })).toBe(false);
      expect(isSubscription(null)).toBe(false);
    });

    it("accepts only the real push services, so the server never posts to a made-up address", () => {
      const keys = { p256dh: "a", auth: "b" };
      // What Chrome, Edge, Firefox and Safari actually hand out.
      for (const endpoint of [
        "https://fcm.googleapis.com/fcm/send/abc:def",
        "https://android.googleapis.com/gcm/send/abc",
        "https://updates.push.services.mozilla.com/wpush/v2/abc",
        "https://wns2-bl2p.notify.windows.com/w/?token=abc",
        "https://web.push.apple.com/QGx1abc",
      ]) {
        expect(isPushServiceUrl(endpoint)).toBe(true);
        expect(isSubscription({ endpoint, keys })).toBe(true);
      }
      // Anything else, including look-alikes, ports and logins in the address.
      for (const endpoint of [
        "https://evil.example/x",
        "https://push.example.net/send/abc",
        "https://fcm.googleapis.com.evil.example/x",
        "https://evilfcm.googleapis.com/x",
        "https://notify.windows.com.evil.example/x",
        "https://evilpush.services.mozilla.com/x",
        "https://fcm.googleapis.com:8443/x",
        "https://user:pass@fcm.googleapis.com/x",
        "http://fcm.googleapis.com/x",
        "https://localhost/x",
        "https://127.0.0.1/x",
        "https://169.254.169.254/latest/meta-data",
        "not a url",
      ]) {
        expect(isPushServiceUrl(endpoint)).toBe(false);
        expect(isSubscription({ endpoint, keys })).toBe(false);
      }
    });

    it("counts push as not set up until both VAPID keys exist", () => {
      expect(vapidFromEnv(() => undefined)).toBeNull();
      expect(vapidFromEnv((n) => (n === "VAPID_PUBLIC_KEY" ? "pub" : undefined))).toBeNull();
      expect(vapidFromEnv((n) => ({ VAPID_PUBLIC_KEY: "pub", VAPID_PRIVATE_KEY: "priv" })[n]))
        .toEqual({ publicKey: "pub", privateKey: "priv", subject: "mailto:support@invoiceprepper.com" });
    });
  });
});
