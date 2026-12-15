/// <reference lib="webworker" />
import * as Effect from "effect/Effect";

declare const self: ServiceWorkerGlobalScope;
declare const __ASSETS__: Record<string, string>;
declare const __VERSION__: string;

const assets = __ASSETS__;
const cacheName = "breaded-app-" + __VERSION__;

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
    for (const key of await self.caches.keys()) {
      if (key !== cacheName && /^breaded-app-[a-f0-9]{64}$/.test(key)) await self.caches.delete(key);
    }
    await self.clients.claim();
  })));
});

self.addEventListener("fetch", event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  // All editors share the shell. Keep the original query string in the address bar.
  const path = url.pathname === "/" ? "/index.html" : url.pathname;
  if (!Object.hasOwn(assets, path)) return;

  // A reload should see a new deployment even while the old worker is active.
  event.respondWith(Effect.runPromise(
    Effect.tryPromise(signal => self.fetch(request, { cache: "no-cache", signal })).pipe(
      Effect.timeout(5000),
      Effect.orElseSucceed(() => Response.error()),
      Effect.flatMap(response => response.ok ? Effect.succeed(response) :
        Effect.tryPromise(async () => await self.caches.match(path, { cacheName }) ?? response)
          .pipe(Effect.orElseSucceed(() => response))),
    ),
  ));
});
