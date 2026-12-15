import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { analyzeBench } from "../dist/bench.js";
import { capture, matches, readWord } from "../dist/bus.js";
import { fromBoard } from "../dist/convert.js";
import { logicTrace } from "../dist/digital.js";
import { compileDrawing } from "../dist/drawing.js";
import { Analyzer } from "../dist/logic-panel.js";
import { readBoard } from "../dist/portable.js";
import { inspect } from "../dist/circuit.js";
import { advanceClock } from "../dist/clock.js";

const input = readFileSync("examples/bus-board.breaded.json", "utf8");
const bench = readBoard(JSON.parse(input)).data;
const { circuit } = analyzeBench(bench);

function buffer() {
  const connections = {
    "V.a": "vcc", "V.b": "gnd", "U.20": "vcc", "U.10": "gnd", "U.19": "gnd", "U.1": "vcc",
    "U.18": "out", "U.17": "adjacent",
  };
  for (let i = 2; i <= 9; ++i) connections["U." + i] = "vcc";
  return { parts: [{ id: "V", kind: "source", volts: 5 }, { id: "U", kind: "ic", chip: "74LS245" }],
    connections, selection: null };
}

test("only the listening port of an enabled transceiver requires a defined input", () => {
  const c = buffer();
  delete c.connections["U.2"];
  const report = inspect(c);
  assert.equal(report.logic.pins["U.18"], "X");
  assert.deepEqual(report.diagnostics.map(d => d.pin), ["U.2"]);
  c.connections["U.19"] = "vcc";
  assert.deepEqual(inspect(c).diagnostics, []);
  c.connections["U.1"] = "gnd";
  c.connections["U.19"] = "gnd";
  assert.ok(inspect(c).diagnostics.some(d => d.pin === "U.18" && d.code === "FloatingInput"));
});

test("feeding a bus input from another port through a load needs a direct wire", () => {
  const c = buffer();
  c.parts.push({ id: "R", kind: "resistor", ohms: 4700 });
  Object.assign(c.connections, { "U.2": "tap", "R.a": "tap", "R.b": "adjacent" });
  assert.match(inspect(c).diagnostics[0].message, /U\.2.*direct wire/);
  assert.throws(() => logicTrace(c, 100), /through a load/);
});

test("Bus output can light a segment through a resistor and release it", () => {
  const c = buffer();
  c.parts.push({ id: "D", kind: "ic", chip: "SEG7-CC" }, { id: "R", kind: "resistor", ohms: 4700 });
  Object.assign(c.connections, { "R.a": "out", "R.b": "bar", "D.7": "bar", "D.3": "gnd" });
  const report = inspect(c);
  assert.deepEqual(report.diagnostics, []);
  assert.equal(report.logic.displays.D.lit, "a");
  assert.equal(report.measurements.volts.bar, 2);
  c.connections["U.19"] = "vcc";
  assert.equal(inspect(c).logic.displays.D.lit, "");
});

test("accelerated clock rejects a competing bus driver but permits a disconnected output", () => {
  const clock = analyzeBench(readBoard(JSON.parse(readFileSync("examples/clock-board.breaded.json", "utf8"))).data).circuit;
  const { parts, connections } = buffer();
  const added = Object.fromEntries(Object.entries(connections).filter(([p]) => p.startsWith("U."))
    .map(([p, net]) => [p, net === "vcc" ? clock.connections["V1.a"] : net === "gnd" ? clock.connections["V1.b"] : net]));
  const c = { ...clock, parts: [...clock.parts, parts[1]], connections: { ...clock.connections, ...added,
    "U.2": clock.connections["V1.b"], "U.18": clock.connections["V2.a"] } };
  assert.throws(() => advanceClock(c, 1), /drive/);
  c.connections["U.19"] = c.connections["V1.a"];
  assert.equal(advanceClock(c, 1).time, "23:59:56");
});

test("the wired byte register increments through overflow and Hold inhibits both loads", () => {
  const trace = capture(circuit, logicTrace(circuit, 25660), "Low.7", "rising");
  assert.deepEqual(trace.diagnostics, []);
  assert.equal(trace.trigger.times.length, 256);
  for (let i = 0; i <= 256; ++i) {
    // The upper carry settles after the register and both adders (18 + 16 + 16 ns).
    const { words, pins } = trace.frames.findLast(f => f.time <= i * 100 + 50);
    const n = i % 256;
    assert.equal(words["Bus.A"].binary, n.toString(2).padStart(8, "0"));
    assert.equal(words["Bus.A"].drive, "ZZZZZZZZ");
    assert.equal(words["Bus.B"].binary, i % 4 < 2 ? "ZZZZZZZZ" : words["Bus.A"].binary);
    assert.equal(words["Bus.B"].drive, words["Bus.B"].binary);
    assert.equal(words["AddLow.Sum"].binary, ((n + 1) % 16).toString(2).padStart(4, "0"));
    assert.equal(pins["AddLow.9"], n % 16 === 15 ? "1" : "0");
    assert.equal(pins["AddHigh.9"], n === 255 ? "1" : "0");
  }
  const parts = bench.parts.map(item => item.part.id === "Hold" ? { ...item, part: { ...item.part, closed: true } } : item);
  const held = analyzeBench({ ...bench, parts }).circuit;
  const last = capture(held, logicTrace(held, 1800), "Bus.19", "falling").frames.at(-1);
  assert.equal(last.words["Bus.A"].hex, "0x00");
});

test("a capture labels real clock edges, retains Z and exports identical board and schematic samples", () => {
  const out = JSON.parse(execFileSync(process.execPath, ["dist/cli.js", "--capture", "500", "Low.7", "rising", "-"], { input }));
  assert.deepEqual(out.trigger, { pin: "Low.7", edge: "rising", times: [100, 200, 300, 400, 500] });
  assert.ok(out.signals.some(p => p.pin === "Low.7" && p.name === "CLK"));
  assert.deepEqual(out.frames.find(f => f.time === 208).words["Bus.B"], { binary: "00000001", hex: "0x01", drive: "00000001" });
  assert.deepEqual(out.frames.find(f => f.time === 408).words["Bus.B"], { binary: "ZZZZZZZZ", hex: null, drive: "ZZZZZZZZ" });
  for (const c of [circuit, compileDrawing(fromBoard(bench))]) {
    const trace = logicTrace(c, 500);
    assert.deepEqual(capture(c, trace, "Low.7", "rising").frames, out.frames);
    assert.deepEqual(matches(trace.frames, "Bus.19", "falling").map(f => f.time), [200]);
    assert.deepEqual(matches(trace.frames, "Bus.18", "change").map(f => f.time), [208, 226, 326, 408]);
    assert.deepEqual(matches(trace.frames, "Bus.18", "rising").map(f => f.time), [326]);
    assert.throws(() => capture(c, trace, "Missing.1", "falling"), /pin/i);
  }
  assert.deepEqual(readWord({ label: "Data", pins: ["a", "b"] }, { pins: { a: "X", b: "0" } }), { binary: "X0", hex: null });
});

test("the analyzer can trigger on a separate clock while stepping only the bus pins", () =>
  Effect.runPromise(Effect.gen(function* () {
    const ui = yield* HtmlPlay.make(Analyzer, { circuit });
    yield* ui.click("Open logic analyzer");
    yield* ui.type(HtmlLocator.label("Signals"), "15"); // Bus.B follows Bus.A and four 4-bit chips
    yield* ui.type(HtmlLocator.label("Trigger pin"), "Low.7");
    const button = name => HtmlLocator.role("button", { name });
    yield* ui.click(button("Next trigger"));
    assert.match(ui.root.text(), /Low\.7 CLK ↑/);
    yield* ui.click(button("Next trigger"));
    assert.match(ui.root.text(), /200 ns/);
    yield* ui.click(button("Next edge"));
    assert.match(ui.root.text(), /208 ns/);
    assert.match(ui.root.text(), /Drive 00000001/);
    yield* ui.click(button("Next edge"));
    assert.match(ui.root.text(), /226 ns/);
    assert.match(ui.root.text(), /Drive 00000010/);
    yield* ui.type(HtmlLocator.label("Trigger pin"), "Bus.19");
    yield* ui.type(HtmlLocator.label("Trigger edge"), "falling");
    yield* ui.click("Previous trigger");
    assert.match(ui.root.text(), /Bus\.19 \/OE ↓/);
    assert.match(ui.root.text(), /Drive ZZZZZZZZ/);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))));
