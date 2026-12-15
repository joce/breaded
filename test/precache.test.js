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
const integrity = bytes => "sha256-" + createHash("sha256").update(bytes).digest("base64");

// Give a fresh instance of the built worker only the persisted CacheStorage.
function start(stores, { fetch = async () => { throw new Error("offline"); }, read = file, worker = script } = {}) {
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
        match: path => self.caches.match(path, { cacheName: name }),
        async put(path, response) {
          if (!stores.has(name)) stores.set(name, new Map());
          stores.get(name).set(path, await response.text());
        },
        async addAll(requests) {
          const entries = new Map();
          for (const request of requests) {
            const url = new URL(request.url);
            assert.equal(url.origin, origin);
            assert.equal(request.cache, "reload");
            const bytes = read(url.pathname);
            assert.equal(request.integrity, integrity(bytes));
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
  runInNewContext(worker, {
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

test("online navigations keep the installed shell until its replacement has every asset", async () => {
  const stores = new Map();
  const html = file("/index.html").toString();
  const oldPath = html.match(/src="(\/assets\/[^"]+\.js)"/)[1];
  const newPath = "/assets/next-release.js";
  const nextHtml = html.replace(oldPath, newPath);
  const nextJs = "/* new release */";
  // Emulate a second release with a different manifest using the compiled worker.
  const worker = script.replace(/breaded-app-[a-f0-9]{64}/, "breaded-app-" + "1".repeat(64))
    .replace(integrity(html), integrity(nextHtml))
    .replace(oldPath, newPath).replace(integrity(file(oldPath)), integrity(nextJs));
  let published = false;
  const read = path => {
    if (path === newPath) return published ? nextJs : "partial deploy";
    return path === "/index.html" ? nextHtml : file(path);
  };
  const fetch = async request => {
    const { pathname } = new URL(request.url);
    if (pathname === oldPath) return new Response("missing", { status: 404 });
    return new Response(read(pathname === "/" ? "/index.html" : pathname));
  };
  const active = start(stores, { fetch });
  await active.install();
  await active.activate();

  const incomplete = start(stores, { worker, read });
  await assert.rejects(incomplete.install());
  assert.deepEqual(incomplete.events, []);
  assert.equal(await (await active.request("/?editor=board")).text(), html);
  assert.deepEqual(Buffer.from(await (await active.request(oldPath)).arrayBuffer()), file(oldPath));

  published = true;
  const complete = start(stores, { worker, read });
  await complete.install();
  assert.equal(await (await active.request("/index.html")).text(), html);
  await complete.activate();
  const offline = start(stores, { worker });
  assert.equal(await (await offline.request("/?editor=schematic")).text(), nextHtml);
  assert.equal(await (await offline.request(newPath)).text(), nextJs);
  // Old HTML can finish importing after the new worker claims its client.
  assert.deepEqual(Buffer.from(await (await offline.request(oldPath)).arrayBuffer()), file(oldPath));
  const third = start(stores, { worker: worker.replace("breaded-app-" + "1".repeat(64), "breaded-app-" + "2".repeat(64)), read });
  await third.install();
  await third.activate();
  assert.equal((await third.request(oldPath)).type, "error");
  assert.equal([...stores.keys()].filter(k => k.startsWith("breaded-app-")).length, 2);
});

test("an evicted cache falls back to the original online request", async () => {
  const stores = new Map();
  const online = start(stores, { fetch: async request => new Response(request.url) });
  const path = "/?editor=schematic&copy=board";
  assert.equal(await (await online.request(path)).text(), origin + path);
  assert.equal((await start(stores).request(path)).type, "error");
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
