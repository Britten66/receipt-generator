// InvoicePrepper service worker: phone notifications, nothing else.
//
// There is no fetch handler on purpose. It never caches or intercepts a page,
// so the app loads exactly as it does without it. It is registered only when
// someone turns notifications on (src/api/push.js).
//
// The server (supabase/functions/send-reminders, push-subscriptions) sends
// { title, body, url, tag }, encrypted for this phone. Adapted from the
// Pitch In app's push-sw.js.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let msg = { title: "InvoicePrepper", body: "You have a reminder.", url: "/", tag: "invoiceprepper" };
  try {
    msg = { ...msg, ...event.data.json() };
  } catch {
    // Not JSON: keep the plain message.
  }
  event.waitUntil(
    self.registration.showNotification(msg.title, {
      body: msg.body,
      tag: msg.tag,
      icon: "/favicons/android-chrome-192x192.png",
      // The small icon in Android's status bar: one colour on clear, or it
      // shows as a white square.
      badge: "/favicons/badge-96.png",
      data: { url: msg.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // Only ever open a page of this app, whatever the message says.
  let url = new URL(event.notification.data?.url || "/", self.registration.scope);
  if (url.origin !== self.location.origin) url = new URL("/", self.registration.scope);
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of open) {
      if (client.url.startsWith(self.registration.scope)) {
        await client.focus();
        // The open app handles it without reloading (App.jsx listens).
        client.postMessage({ type: "open-url", url: url.href });
        return;
      }
    }
    await self.clients.openWindow(url.href);
  })());
});
