// Network-first navigations. Never store feeds, chat history, or session responses.
// Persist only the device language so offline pages and push alerts can use it.
const prefs = "openbook-device-v1";
const languagePath = "/.openbook-language";
self.addEventListener("message", (event) => {
  if (
    event.data?.type !== "language" ||
    !["en", "bn"].includes(event.data.value)
  )
    return;
  event.waitUntil(
    caches
      .open(prefs)
      .then((cache) => cache.put(languagePath, new Response(event.data.value)))
      .catch(() => {}),
  );
});
async function bengali() {
  try {
    return (
      (await (await caches.open(prefs)).match(languagePath))
        ?.text()
        .then((text) => text === "bn") ?? false
    );
  } catch {
    return false;
  }
}
self.addEventListener("install", (event) =>
  event.waitUntil(self.skipWaiting()),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(async () => {
      const bn = await bengali();
      const offline = bn
        ? "আপনি অফলাইনে আছেন। মেসেজ ও পোস্ট দেখতে আবার সংযোগ দিন।"
        : "You’re offline. Reconnect to see your latest messages and posts.";
      return new Response(
        `<!doctype html><html lang="${bn ? "bn" : "en"}"><meta name="viewport" content="width=device-width, initial-scale=1"><title>OpenBook</title><main style="font:16px system-ui;padding:12vh 8vw;color:#142a50"><h1>OpenBook</h1><p>${offline}</p><a href="/feed">${bn ? "আবার চেষ্টা করুন" : "Try again"}</a></main></html>`,
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }),
  );
});

self.addEventListener("push", (event) => {
  const kind = event.data?.text();
  const chat = kind === "message";
  const path = chat ? "/messages" : "/notifications";
  event.waitUntil(
    bengali().then((bn) =>
      self.registration.showNotification(chat ? "OpenMessage" : "OpenBook", {
        body: bn
          ? kind === "test"
            ? "এই ডিভাইসে বিজ্ঞপ্তি কাজ করছে।"
            : chat
              ? "আপনার একটি নতুন মেসেজ এসেছে।"
              : "OpenBook-এ নতুন কার্যকলাপ রয়েছে।"
          : kind === "test"
            ? "Notifications are working on this device."
            : chat
              ? "You have a new message."
              : "You have new activity on OpenBook.",
        icon: "/app192.png?v=2",
        badge: "/badge96.png?v=2",
        tag: path,
        renotify: true,
        data: { path },
      }),
    ),
  );
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path =
    event.notification.data?.path === "/messages"
      ? "/messages"
      : "/notifications";
  const url = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const target = windows.find((w) => w.url === url);
      if (target) return target.focus();
      // Leave an existing draft in another tab intact.
      return self.clients.openWindow(url);
    })(),
  );
});
