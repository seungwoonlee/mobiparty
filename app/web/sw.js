// 알림을 받아 보여 주고, 누르면 그 던전으로 간다. 화면 파일은 저장해 두지 않는다.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(clients.claim()));
self.addEventListener("push", (e) => {
  const m = e.data?.json() ?? { title: "MobiParty", body: "새 소식이 있어요", tier: "" };
  e.waitUntil(self.registration.showNotification(m.title, { body: m.body, icon: "/icon-192.png", badge: "/badge.png", tag: m.title + m.body, renotify: true, data: m.tier, vibrate: [200, 100, 200] }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = "/#" + (e.notification.data || "");
  e.waitUntil((async () => {
    const open = (await clients.matchAll({ type: "window", includeUncontrolled: true }))[0];
    if (!open) return clients.openWindow(url);
    open.postMessage({ jump: e.notification.data });
    return open.focus();
  })());
});
