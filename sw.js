const namespace = `xingce-assistant:${self.registration.scope}`;
const version = "v82";
const cacheName = `${namespace}:${version}`;
const shell = new URL("./index.html", self.registration.scope).href;
const symbols = ["grid", "book", "chart", "settings", "arrow", "left", "check", "target", "clock", "calendar", "spark", "focus"];
const paths = [
  "./index.html", "./styles.css", "./app.js", "./draft-storage.js", "./preset-storage.js", "./questions.js", "./learning.js", "./calculation.js", "./migration.js", "./math-notation.js",
  "./reasoning.js", "./reasoning-ui.js", "./mind-model.js", "./mind-levels.js", "./rotation-levels.js", "./mind-settings.js", "./mind.js", "./activities.js", "./local-writes.js",
  "./sync.js", "./mistake-removals.js", "./sync-config.js", "./sync-state.js", "./sync-preferences.js", "./history-store.js", "./attempt-record.js", "./draft-sync.js",
  "./training-plan.js", "./training-plan-ui.js",
  "./manifest.webmanifest", "./assets/icon-32.png?v=63", "./assets/icon-192.png?v=63", "./assets/icon-512.png?v=63",
  "./assets/apple-touch-icon.png?v=63", "./assets/maskable-512.png?v=63",
  ...symbols.map(name => `./assets/${name}.png`),
];
const urls = new Set(paths.map(path => new URL(path, self.registration.scope).href));

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await cache.addAll([...urls].map(url => new Request(url, { cache: "reload" })));
    const page = await cache.match(shell);
    if (!page || !(await page.text()).includes(`<meta name="app-version" content="${version}">`)) {
      throw new Error("Application assets are still being published");
    }
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(`${namespace}:`) && key !== cacheName)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", event => {
  if (event.data === "APP_VERSION") event.ports[0]?.postMessage(version);
});

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET") return;
  if (request.mode === "navigate") {
    const url = new URL(request.url);
    const scope = new URL(self.registration.scope);
    if (url.origin === scope.origin && [scope.pathname, new URL(shell).pathname].includes(url.pathname)) {
      event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(shell)) ?? fetch(request)));
    }
  } else if (urls.has(request.url)) {
    event.respondWith(caches.open(cacheName).then(async cache => (await cache.match(request)) ?? fetch(request)));
  }
});
