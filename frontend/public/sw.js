// Network-first navigations. Never store feeds, chat history, or session responses.
self.addEventListener("install", (event) =>
  event.waitUntil(self.skipWaiting()),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);
self.addEventListener("fetch", (event) => {
  if (event.request.mode !== "navigate") return;
  event.respondWith(
    fetch(event.request).catch(
      () =>
        new Response(
          '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>OpenBook</title><main style="font:16px system-ui;padding:12vh 8vw;color:#142a50"><h1>OpenBook</h1><p>You’re offline. Reconnect to see your latest messages and posts.</p><a href="/feed">Try again</a></main>',
          { headers: { "Content-Type": "text/html; charset=utf-8" } },
        ),
    ),
  );
});

self.addEventListener("push", (event) => {
  const kind = event.data?.text();
  const chat = kind === "message";
  const path = chat ? "/messages" : "/notifications";
  event.waitUntil(
    self.registration.showNotification(chat ? "OpenMessage" : "OpenBook", {
      body:
        kind === "test"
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
