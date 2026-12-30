// Keeps the archive readable without a network once it has been opened.
const CACHE = "fieldnotes-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// The page loads before this worker controls it, so it sends the list of files it used.
self.addEventListener("message", (event) => {
  if (event.data?.type !== "keep") return;
  event.waitUntil(
    caches.open(CACHE).then(async (cache) => {
      // Hashed assets never change. Everything else is fetched again, so "/" and its assets match.
      const fresh = await Promise.all(
        event.data.urls.map(async (url) => {
          const hashed = new URL(url, self.location.origin).pathname.startsWith("/assets/");
          if (hashed && (await cache.match(url))) return true;
          return cache.add(new Request(url, { cache: "reload" })).then(() => true, () => false);
        }),
      );
      // Old assets go only once their replacements are stored. The model runtime is loaded by a
      // worker, so the page cannot list it and it stays.
      if (fresh.every(Boolean)) {
        const wanted = new Set(event.data.urls.map((u) => new URL(u, self.location.origin).href));
        for (const { url } of await cache.keys()) {
          if (!wanted.has(url) && !/\/(?:embed-worker|ort-wasm)[^/]*$/.test(url)) await cache.delete(url);
        }
      }
      event.source?.postMessage({ type: "kept" });
    }),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/assets/")) {
    // Hashed names never change content
    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ??
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              event.waitUntil(caches.open(CACHE).then((c) => c.put(request, copy)));
            }
            return response;
          }),
      ),
    );
    return;
  }
  const key = request.mode === "navigate" ? "/" : request;
  event.respondWith(
    fetch(request).catch(async () => (await caches.match(key)) ?? Response.error()),
  );
});
