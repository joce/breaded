import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { Analyzer } from "../dist/logic-panel.js";
import { compileDrawing } from "../dist/drawing.js";
import { readDrawing } from "../dist/portable.js";

const example = readDrawing(JSON.parse(readFileSync("examples/timer.breaded.json", "utf8")));
const circuit = compileDrawing(example.data);
const play = steps => Effect.runPromise(Effect.gen(steps).pipe(Effect.scoped, Effect.provide(TestHost.layer())));
const { label, role } = HtmlLocator;
const button = name => role("button", { name });

test("manual pulses follow the selected timer even while probing its downstream inverter", () => play(function* () {
  const parts = [...circuit.parts], connections = { ...circuit.connections };
  const shared = new Set([connections["V1.a"], connections["V1.b"]]);
  for (const p of circuit.parts.filter(p => p.id !== "V1" && p.id !== "U2")) {
    parts.push({ ...p, id: "B" + p.id });
    for (const [pin, net] of Object.entries(circuit.connections)) {
      if (pin.startsWith(p.id + ".")) connections["B" + pin] = shared.has(net) ? net : "B" + net;
    }
  }
  connections["U2.1"] = connections["BU1.3"];
  const ui = yield* HtmlPlay.make(Analyzer, { circuit: { ...circuit, connections, parts } });
  yield* ui.click("Open logic analyzer");
  yield* ui.type(label("Signals"), "1");
  yield* ui.type(label("Signals"), "2");
  yield* ui.click(button("Manual"));
  assert.match(ui.root.text(), /BU1\.3 · 0 rising edges/);
  assert.match(ui.root.text(), /U2\.1 · 0/);
  yield* ui.click(button("Send pulse"));
  assert.match(ui.root.text(), /BU1\.3 · 1 rising edge/);
  yield* ui.type(label("Signals"), "0");
  assert.doesNotMatch(ui.root.text(), /BU1\.3 · 1 rising edge/);
  assert.match(ui.root.text(), /U1\.3 · 1 rising edge/);
}));

test("the analyzer measures a complete 555 cycle and probes the capacitor at both thresholds", () => play(function* () {
  const ui = yield* HtmlPlay.make(Analyzer, { circuit });
  yield* ui.click("Open logic analyzer");
  assert.match(ui.root.text(), /37\.43 ms/);
  assert.match(ui.root.text(), /59\.26%/);
  yield* ui.click("Next edge");
  assert.match(ui.root.text(), /Capacitor · 3\.333 V/);
  assert.match(ui.root.text(), /U1\.3 · 0/);
  yield* ui.click("Next edge");
  assert.match(ui.root.text(), /Capacitor · 1\.667 V/);
  assert.match(ui.root.text(), /U1\.3 · 1/);
  yield* ui.type(label("Time span"), "1000000");
  assert.match(ui.root.text(), /capture two rising edges/);
  assert.doesNotMatch(ui.root.text(), /59\.26%/);
  yield* ui.type(label("Time span"), "600000000000");
  assert.match(ui.root.text(), /Shorten/);
  yield* ui.type(label("Time span"), "200000000");
  assert.match(ui.root.text(), /59\.26%/);
}));

test("manual pulses replay through the demo inverter and clear on returning to oscillator mode", () => play(function* () {
  const ui = yield* HtmlPlay.make(Analyzer, { circuit });
  yield* ui.click("Open logic analyzer");
  yield* ui.click(button("Manual"));
  yield* ui.click(button("Switch bounce"));
  yield* ui.click(button("Send pulse"));
  assert.match(ui.root.text(), /5 rising edges/);
  yield* ui.click(button("Debounce"));
  assert.match(ui.root.text(), /1 rising edge/);
  yield* ui.type(label("Signals"), "1");
  assert.match(ui.root.text(), /U2\.1 · 1/);
  assert.match(ui.root.text(), /U2\.4 · 0/);
  yield* ui.click(button("Send pulse"));
  assert.match(ui.root.text(), /2 rising edges/);
  yield* ui.click("Next edge");
  assert.match(ui.root.text(), /U2\.1 · 0/);
  assert.match(ui.root.text(), /U2\.4 · 0/);
  yield* ui.click("Next edge");
  assert.match(ui.root.text(), /U2\.4 · 1/);
  yield* ui.click(button("Clear pulses"));
  assert.match(ui.root.text(), /0 rising edges/);
  yield* ui.click(button("Send pulse"));
  yield* ui.click(button("Oscillator"));
  yield* ui.type(label("Signals"), "0");
  assert.match(ui.root.text(), /59\.26%/);
  yield* ui.click(button("Manual"));
  assert.match(ui.root.text(), /0 rising edges/);
}));
