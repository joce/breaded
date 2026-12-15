import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { sep } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { Effect } from "effect";
import { prepareOffline } from "../dist/offline.js";

const origin = "https://breaded.test";
const web = new URL("../dist/web/", import.meta.url);
const script = readFileSync(new URL("sw.js", web), "utf8");
const file = path => readFileSync(new URL("." + path, web));
const previous = "breaded-app-" + "0".repeat(64);

// Give a fresh instance of the built worker only the persisted CacheStorage.
function start(stores, { fetch = async () => { throw new Error("offline"); }, read = file } = {}) {
  const listeners = {};
  const events = [];
  const self = {
    location: new URL(origin),
    addEventListener: (name, handler) => { listeners[name] = handler; },
    skipWaiting: async () => events.push("skip"),
    clients: { claim: async () => events.push("claim") },
    fetch,
    caches: {
      keys: async () => [...stores.keys()],
      delete: async name => stores.delete(name),
      open: async name => ({
        async addAll(requests) {
          const entries = new Map();
          for (const request of requests) {
            const url = new URL(request.url);
            assert.equal(url.origin, origin);
            assert.equal(request.cache, "reload");
            const bytes = read(url.pathname);
            assert.equal(request.integrity, "sha256-" + createHash("sha256").update(bytes).digest("base64"));
            entries.set(url.pathname, bytes);
          }
          stores.set(name, entries);
          events.push("cached");
        },
      }),
      async match(path, { cacheName }) {
        const bytes = stores.get(cacheName)?.get(path);
        return bytes && new Response(bytes);
      },
    },
  };
  class WorkerRequest extends Request {
    constructor(path, options) { super(new URL(path, origin), options); }
  }
  runInNewContext(script, {
    self, URL, Request: WorkerRequest, Response, AbortController, setTimeout, clearTimeout, queueMicrotask,
  });
  function dispatch(type, request) {
    let result;
    const accept = promise => { result = promise; };
    listeners[type]({ request, waitUntil: accept, respondWith: accept });
    return result;
  }
  return {
    events, install: () => dispatch("install"), activate: () => dispatch("activate"),
    request: (path, method = "GET") => dispatch("fetch", new WorkerRequest(path, { method })),
  };
}

test("a restarted worker serves every editor and built asset offline", async () => {
  const stores = new Map([[previous, new Map()], ["breaded-projects", new Map()], ["other", new Map()]]);
  const first = start(stores);
  await first.install();
  assert.ok(stores.has(previous));
  await first.activate();
  assert.deepEqual(first.events, ["cached", "skip", "claim"]);
  assert.ok(!stores.has(previous) && stores.has("breaded-projects") && stores.has("other"));

  const offline = start(stores);
  const routes = ["/", "/?editor=board", "/?editor=schematic", "/?editor=schematic&copy=board", "/index.html?other"];
  for (const path of routes) {
    assert.equal(await (await offline.request(path)).text(), file("/index.html").toString());
  }
  for (const name of readdirSync(web, { recursive: true })) {
    const path = "/" + name.split(sep).map(encodeURIComponent).join("/");
    if (name === "sw.js" || !statSync(new URL("." + path, web)).isFile()) continue;
    const response = await offline.request(path);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), file(path), path);
  }
  assert.equal(offline.request("/sw.js"), undefined);
  assert.equal(offline.request("/api"), undefined);
  assert.equal(offline.request("/", "POST"), undefined);
  assert.equal(offline.request("https://other.test/toast.svg"), undefined);
});

test("an incomplete update cannot take over, and online reloads prefer fresh assets", async () => {
  const stores = new Map([[previous, new Map()]]);
  const incomplete = start(stores, { read: () => Buffer.from("partial deploy") });
  await assert.rejects(incomplete.install());
  assert.deepEqual(incomplete.events, []);
  assert.ok(stores.has(previous));

  const online = start(stores, { fetch: async request => new Response("new " + request.url) });
  await online.install();
  await online.activate();
  for (const path of ["/?editor=board", "/toast.svg"]) {
    assert.equal(await (await online.request(path)).text(), "new " + origin + path);
  }
});

test("offline readiness follows activation and handles blocked or failed registration", async t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, "navigator", descriptor);
    else delete globalThis.navigator;
  });
  const navigator = {};
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: navigator });
  const prepare = () => Effect.runPromise(prepareOffline);
  assert.equal(await prepare(), false);
  navigator.serviceWorker = { register: async () => { throw new Error("blocked"); } };
  assert.equal(await prepare(), false);
  navigator.serviceWorker.register = async () => ({ active: Object.assign(new EventTarget(), { state: "activated" }) });
  assert.equal(await prepare(), true);
  for (const state of ["redundant", "activated"]) {
    const worker = Object.assign(new EventTarget(), { state: "installing" });
    navigator.serviceWorker.register = async path => {
      assert.equal(path, "/sw.js");
      return { installing: worker };
    };
    const result = prepare();
    await new Promise(resolve => setImmediate(resolve));
    worker.state = state;
    worker.dispatchEvent(new Event("statechange"));
    assert.equal(await result, state === "activated");
  }
});
