import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

// The GitHub Ubuntu runner includes Chrome. Use an isolated profile so this
// check never needs to stop or modify a developer's running browser.
if (process.env.GITHUB_ACTIONS === "true" && process.platform === "linux") {
  test("the production site survives a full Chrome restart with the origin offline", { timeout: 60000 }, async t => {
    const profile = await mkdtemp(join(tmpdir(), "breaded-ci-"));
    t.after(() => rm(profile, { recursive: true, force: true, maxRetries: 3 }));
    const web = new URL("../dist/web/", import.meta.url);
    const chrome = async (url, ...args) => {
      const result = await promisify(execFile)("google-chrome", [
        "--headless", "--disable-background-networking", "--no-first-run", "--disable-extensions",
        "--user-data-dir=" + profile, "--dump-dom", ...args, url,
      ], { timeout: 24000, maxBuffer: 4 * 1024 * 1024 });
      return result.stdout;
    };

    // Hold the outer document's load event until the real app inside its
    // iframe has activated the service worker. The cached shell is unmodified.
    let activated = false;
    let release;
    const server = createServer(async (request, response) => {
      response.setHeader("Cache-Control", "no-store");
      const path = new URL(request.url, "http://localhost").pathname;
      if (path === "/install") {
        response.setHeader("Content-Type", "text/html");
        return response.end(`<!doctype html><iframe src="/"></iframe><img src="/gate">
          <script>
          navigator.serviceWorker.ready.then(() => fetch("/active", {method:"POST"}))
          </script>`);
      }
      if (path === "/gate") {
        if (activated) return response.end();
        release = () => response.end();
        return;
      }
      if (path === "/active") {
        activated = true;
        response.end();
        return release?.();
      }
      const asset = new URL(path === "/" ? "index.html" : "." + path, web);
      if (!asset.href.startsWith(web.href)) return response.writeHead(404).end();
      try {
        const bytes = await readFile(asset);
        const mime = { js: "text/javascript", html: "text/html", css: "text/css", svg: "image/svg+xml" };
        response.setHeader("Content-Type", mime[path === "/" ? "html" : path.split(".").at(-1)] ?? "application/octet-stream");
        response.end(bytes);
      } catch { response.writeHead(404).end(); }
    });
    t.after(() => { server.closeAllConnections(); server.close(); });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const origin = "http://127.0.0.1:" + server.address().port;
    await chrome(origin + "/install");
    assert.equal(activated, true);
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));

    // The first process has exited and even loopback traffic now goes to
    // an unavailable proxy. This editor URL was never requested online.
    const offline = await chrome(origin + "/?editor=schematic", "--proxy-server=http://127.0.0.1:1",
      "--proxy-bypass-list=<-loopback>", "--virtual-time-budget=3000");
    assert.ok(offline.includes("Build your first circuit") && offline.includes('id="paper"'),
      "The restarted browser did not render the offline editor. " + offline.slice(0, 500));
  });
}
