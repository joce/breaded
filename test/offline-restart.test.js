import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { promisify } from "node:util";

// Runs in the test page around the production iframe. Use real frame
// timestamps here. The virtual clock is only for the later restart check.
async function exerciseComputer(boardIds) {
  const iframe = document.querySelector("iframe");
  const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
  async function until(check, description, limit = 5000) {
    const start = performance.now();
    while (!check()) {
      if (performance.now() - start > limit) throw new Error("Timed out waiting for " + description);
      await nextFrame();
    }
  }
  // Observe the app that actually requested installation. The outer test
  // page can start waiting for a registration before the iframe even exists.
  await until(() => {
    const status = iframe.contentDocument?.querySelector(".offline")?.textContent;
    if (status === "Online only") throw new Error("The app could not install the offline cache");
    return status === "Offline ready" && iframe.contentWindow.navigator.serviceWorker.controller;
  }, "the production app to confirm service worker activation", 12000);
  await fetch("/active", { method: "POST" });
  const lesson = iframe.contentDocument;
  const resistance = lesson.getElementById("R1");
  resistance.value = "500";
  resistance.dispatchEvent(new iframe.contentWindow.Event("input", { bubbles: true }));
  const current = () => lesson.querySelector(".meter output")?.textContent;
  const across = (part, value) => [...lesson.querySelectorAll(".meter .row")].some(row =>
    row.textContent.startsWith("Across " + part) && row.querySelector("strong")?.textContent === value);
  await until(() => current() === "6.00 mA", "a custom First light circuit");
  const practiceButton = name => [...lesson.querySelectorAll("button")].find(b => b.textContent.trim() === name);
  practiceButton("Probe voltage").click();
  await until(() => lesson.querySelector(".probes"), "voltage targets");
  for (const hole of ["B1.g23", "B1.g9"]) {
    // Hit-test through the LED and switch just as a pointer would.
    const target = lesson.querySelector('[data-hole="' + hole + '"]');
    const r = target.getBoundingClientRect();
    const hit = lesson.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    if (hit !== target) throw new Error("Part intercepts probe at " + hole);
    hit.dispatchEvent(new iframe.contentWindow.MouseEvent("click", { bubbles: true }));
    await until(() => lesson.querySelector('[aria-label="Probe hole"]').value === hole, "probe at " + hole);
    if (current() !== "6.00 mA") throw new Error("Probing changed the circuit");
  }
  practiceButton("Probe voltage").click();
  await until(() => lesson.querySelector('.board [aria-label="Reverse the LED"]'), "part controls after probing");
  practiceButton("Practice").click();
  await until(() => practiceButton("Half as much") && current() === "9.09 mA", "fresh practice circuit");
  practiceButton("Half as much").click();
  await until(() => current() === "4.55 mA", "practice result");
  practiceButton("Schematic").click();
  await until(() => lesson.querySelector(".diagram.schematic") && current() === "4.55 mA", "same result on the schematic");
  practiceButton("Next question").click();
  await until(() => practiceButton("Floating") && current() === "9.09 mA", "switch prediction");
  practiceButton("Floating").click();
  await until(() => current() === "0.00 mA" && across("R1", "0.00 V") && across("D1", "Floating"), "floating LED");
  await until(() => lesson.activeElement === lesson.querySelector("aside h1"), "focus after choosing the third answer");
  practiceButton("Next question").click();
  await until(() => practiceButton("No current, −5 V"), "polarity prediction");
  practiceButton("No current, −5 V").click();
  await until(() => current() === "0.00 mA" && across("D1", "-5.00 V"), "reverse voltage");
  practiceButton("Finish").click();
  const restored = doc => doc?.getElementById("R1")?.value === "500" && doc.querySelector(".diagram.board");
  await until(() => restored(lesson), "original lesson after practice");
  iframe.src = "/";
  await until(() => iframe.contentDocument !== lesson &&
    restored(iframe.contentDocument), "saved lesson after offline reload");
  iframe.src = "/?editor=board";
  const chooser = 'select[aria-label="Example board"]';
  await until(() => iframe.contentDocument?.querySelector(chooser), "offline board editor");
  if (!iframe.contentWindow.navigator.serviceWorker.controller) throw new Error("Board opened outside worker scope");
  const doc = iframe.contentDocument;
  const panel = () => doc.querySelector('section[aria-label="8-bit computer"]');
  const fits = () => {
    const paper = doc.getElementById("paper").getBoundingClientRect();
    const top = doc.querySelector(".toolstrip").getBoundingClientRect().bottom;
    const bottom = doc.querySelector(".paper-footer").getBoundingClientRect().top;
    return boardIds.every(id => {
      const box = doc.querySelector('#paper [aria-label="Move ' + id + '"]')?.getBoundingClientRect();
      return box?.width > 0 && box.height > 0 && box.top >= top && box.bottom <= bottom &&
        box.left >= paper.left && box.right <= paper.right;
    });
  };
  async function measure(label, rendered) {
    const button = [...doc.querySelectorAll("button")].find(b => b.textContent.trim() === label);
    if (!button || button.disabled) throw new Error("Unavailable button " + label);
    const start = performance.now();
    button.click();
    await until(() => rendered() && fits(), label + " with all boards visible");
    // Allow a paint between the two callbacks after the new DOM is ready.
    await nextFrame();
    await nextFrame();
    return Math.round(performance.now() - start);
  }
  const select = doc.querySelector(chooser);
  select.closest("details").open = true;
  const option = [...select.options].find(o => o.textContent === "8-bit computer");
  if (!option) throw new Error("Missing 8-bit computer example");
  select.value = option.value;
  const load = await measure("Load example", panel);
  const step = await measure("Step instruction", () => panel()?.innerText.includes("Step 1"));
  const halt = await measure("Run to halt", () => panel()?.innerText.includes("Halted") &&
    panel().querySelector('[aria-label="Displays 2A"]'));
  const nextProject = doc.querySelector(chooser);
  const letters = [...nextProject.options].find(o => o.textContent === "Spell TRY with segments");
  if (!letters) throw new Error("Missing letter display example");
  nextProject.closest("details").open = true;
  nextProject.value = letters.value;
  nextProject.form.querySelector('button[type="submit"]').click();
  await until(() => {
    const strip = doc.querySelector('[aria-label="Live segments"]');
    return strip && [...strip.querySelectorAll("small")].map(n => n.textContent).join(" ") === "T · 9 R · 14 Y · 16";
  }, "three ordered display carriers in the offline editor");
  function fitIn(frame, width, height) {
    iframe.style.width = width + "px";
    iframe.style.height = height + "px";
    [...frame.querySelectorAll(".zoom button")].find(b => b.textContent === "Fit").click();
  }
  function unobscured(frame, selector) {
    const top = frame.querySelector(".toolstrip").getBoundingClientRect().bottom;
    const bottom = frame.querySelector(".paper-footer").getBoundingClientRect().top;
    const parts = [...frame.querySelectorAll(selector)];
    return parts.length && parts.every(part => {
      const box = part.getBoundingClientRect();
      return (box.height > 0 || box.width > 0) && box.top >= top && box.bottom <= bottom;
    });
  }
  fitIn(doc, 640, 360);
  await until(() => unobscured(doc, ".board-face"), "board clear of controls in landscape");
  iframe.contentWindow.location.reload();
  await until(() => iframe.contentDocument !== doc && iframe.contentDocument?.querySelector(".board-face") &&
    unobscured(iframe.contentDocument, ".board-face"), "clear landscape view on reload");
  iframe.style.width = iframe.style.height = "100%";
  localStorage.setItem("breaded.board-copy.v1", JSON.stringify({
    symbols: [
      { part: { id: "V1", kind: "source", volts: 5 }, at: { x: 200, y: 200 }, turn: 0 },
      { part: { id: "R1", kind: "resistor", ohms: 330 }, at: { x: 200, y: 400 }, turn: 0 },
    ],
    wires: [], junctions: [],
  }));
  iframe.src = "/?editor=schematic&copy=board";
  const terminal = name => iframe.contentDocument?.querySelector('[aria-label="Terminal ' + name + '"]');
  await until(() => terminal("V1.a") && terminal("R1.a"), "keyboard wiring fixture");
  function activate(name, key) {
    const pin = terminal(name);
    pin.focus();
    pin.dispatchEvent(new iframe.contentWindow.KeyboardEvent("keydown", { key, bubbles: true }));
  }
  activate("V1.a", "Enter");
  await until(() => terminal("V1.a").classList.contains("active"), "start of wire");
  activate("R1.a", "Enter");
  await until(() => iframe.contentDocument.querySelector(".wirepath .copper"), "completed wire");
  if (iframe.contentDocument.activeElement !== terminal("R1.a")) throw new Error("Focus moved after wiring");
  const sketch = iframe.contentDocument;
  const inspect = sketch.querySelector('[aria-label="Inspect element"]');
  inspect.value = "V1";
  inspect.dispatchEvent(new iframe.contentWindow.Event("input", { bubbles: true }));
  await until(() => {
    const top = sketch.querySelector(".toolstrip").getBoundingClientRect().bottom;
    const bottom = sketch.querySelector(".paper-footer").getBoundingClientRect().top;
    const a = terminal("V1.a").getBoundingClientRect();
    const b = terminal("V1.b").getBoundingClientRect();
    return b.x - a.x >= 119 && Math.abs(a.y + a.height / 2 - (top + bottom) / 2) < 1;
  }, "inspector selection centered at a readable scale");
  const circuits = sketch.querySelector('[aria-label="Example circuit"]');
  circuits.closest("details").open = true;
  circuits.value = [...circuits.options].find(o => o.textContent === "Charging capacitor").value;
  circuits.form.querySelector('button[type="submit"]').click();
  await until(() => terminal("C1.a"), "charging capacitor example");
  fitIn(sketch, 320, 568);
  await until(() => unobscured(sketch, ".component, .terminal, .wirepath .copper"), "schematic clear of controls in portrait");
  circuits.value = [...circuits.options].find(o => o.textContent === "RLC resonance").value;
  circuits.form.querySelector('button[type="submit"]').click();
  await until(() => terminal("L1.a"), "RLC resonance example");
  const source = sketch.querySelector('[aria-label="Select V1"]');
  const ring = source.querySelector("circle").getBoundingClientRect();
  const frequency = [...source.querySelectorAll("text")].find(el => el.textContent === "1000Hz");
  if (!frequency || frequency.getBoundingClientRect().right >= ring.left) {
    throw new Error("RLC frequency label touches the source symbol");
  }
  return { load, step, halt };
}

// The GitHub Ubuntu runner includes Chrome. Use an isolated profile so this
// check never needs to stop or modify a developer's running browser.
if (process.env.GITHUB_ACTIONS === "true" && process.platform === "linux") {
  test("the offline site runs the 8-bit computer and survives a full Chrome restart", { timeout: 60000 }, async t => {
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

    // Keep Chrome's DOM dump waiting for the in-page test to finish.
    // The installed app, cached shell and service worker are unmodified.
    const project = JSON.parse(await readFile(new URL("../examples/computer-board.breaded.json", import.meta.url)));
    const boardIds = project.data.boards.map(board => board.id);
    assert.ok(boardIds.length > 1);
    let activated = false;
    let timings;
    let release;
    const server = createServer(async (request, response) => {
      response.setHeader("Cache-Control", "no-store");
      const path = new URL(request.url, "http://localhost").pathname;
      if (path === "/install") {
        // The inlined test compares the actual UTF-8 display labels, including ·.
        response.setHeader("Content-Type", "text/html; charset=utf-8");
        return response.end(`<!doctype html>
          <iframe src="/" style="position:fixed;inset:0;width:100%;height:100%;border:0"></iframe><img src="/gate">
          <script>
          (${exerciseComputer})(${JSON.stringify(boardIds)})
            .catch(error => ({error: String(error)}))
            .then(result => fetch("/done?result=" + encodeURIComponent(JSON.stringify(result)), {method:"POST"}))
          </script>`);
      }
      if (path === "/gate") {
        if (timings) return response.end();
        release = () => response.end();
        return;
      }
      if (path === "/active") {
        activated = true;
        return response.end();
      }
      if (path === "/done") {
        timings = JSON.parse(new URL(request.url, "http://localhost").searchParams.get("result"));
        response.end();
        return release?.();
      }
      // After installation only the CI endpoints work. A cache miss on
      // the new editor navigation or any asset is a real network error.
      if (activated) return request.socket.destroy();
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
    await chrome(origin + "/install", "--window-size=1440,960");
    assert.ok(timings && !timings.error, timings?.error ?? (activated ? "Missing offline results" : "Activation did not complete"));
    assert.equal(activated, true);
    for (const key of ["load", "step", "halt"]) assert.ok(timings[key] > 0);
    t.diagnostic(`Offline computer, ${boardIds.length} boards visible. Load ${timings.load} ms, step ${timings.step} ms, run to halt ${timings.halt} ms.`);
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
