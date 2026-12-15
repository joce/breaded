/// <reference lib="webworker" />
import * as Effect from "effect/Effect";

declare const self: ServiceWorkerGlobalScope;
declare const __ASSETS__: Record<string, string>;
declare const __VERSION__: string;

const assets = __ASSETS__;
const cacheName = "breaded-app-" + __VERSION__;
const release = /^breaded-app-[a-f0-9]{64}$/;
const metadata = "breaded-releases";
const active = "/.breaded-active";

self.addEventListener("install", event => {
  event.waitUntil(Effect.runPromise(Effect.tryPromise(async () => {
    const cache = await self.caches.open(cacheName);
    // One atomic batch. A partial deployment must not replace a working copy.
    await cache.addAll(Object.entries(assets).map(([path, integrity]) =>
      new Request(path, { cache: "reload", integrity })));
    await self.skipWaiting();
  })));
});

self.addEventListener("activate", event => {
  event.waitUntil(Effect.runPromise(Effect.tryPromise(async () => {
    // A navigation may already have received the previous HTML when
    // claim() switches controllers. Keep one release for its hashed imports.
    // Track activation explicitly so a rollback also keeps the right cache.
    const versions = (await self.caches.keys()).filter(key => release.test(key) && key !== cacheName);
    const record = await self.caches.open(metadata);
    let previous = await (await record.match(active))?.text();
    if (!previous) {
      // Upgrading an installation from before activation tracking.
      for (const key of versions.toReversed()) {
        if (await self.caches.match("/index.html", { cacheName: key })) { previous = key; break; }
      }
    }
    await record.put(active, new Response(cacheName));
    for (const key of versions) if (key !== previous) await self.caches.delete(key);
    await self.clients.claim();
  })));
});

self.addEventListener("fetch", event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  // All editors share the shell. Keep the original query string in the address bar.
  const path = url.pathname === "/" ? "/index.html" : url.pathname;
  const installed = Object.hasOwn(assets, path);
  if (!installed && !/^\/assets\/[\w.-]+-[\w-]{8,}\.(js|css)$/.test(path)) return;

  // Keep the HTML and its hashed dependencies on the active version. A
  // successful HTTP response alone cannot prove that a rollout is complete.
  event.respondWith(Effect.runPromise(
    Effect.tryPromise(async () => {
      if (installed) return self.caches.match(path, { cacheName });
      for (const key of await self.caches.keys()) {
        if (!release.test(key) || key === cacheName) continue;
        const asset = await self.caches.match(path, { cacheName: key });
        if (asset) return asset;
      }
      return undefined;
    }).pipe(
      Effect.orElseSucceed(() => undefined),
      Effect.flatMap(hit => hit ? Effect.succeed(hit) :
        Effect.tryPromise(signal => self.fetch(request, { cache: "no-cache", signal })).pipe(
          Effect.timeout(5000),
          Effect.orElseSucceed(() => Response.error()),
        )),
    ),
  ));
});
