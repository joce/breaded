import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { ChipBuilder } from "../dist/chip-builder.js";
import { compileChip } from "../dist/combinational.js";
import { checkLibrary, emptyLibrary } from "../dist/library.js";
import { simulateLogic } from "../dist/logic.js";
import { findLocal, localGates } from "../dist/trusted.js";
import { advice } from "../dist/advice.js";
import { inspect } from "../dist/circuit.js";
import { advanceClock } from "../dist/clock.js";
import { compileBench } from "../dist/bench.js";
import { compileDrawing, nets } from "../dist/drawing.js";
import { measure } from "../dist/measure.js";
import { installed } from "../dist/installed.js";
import { parseFile } from "../dist/portable.js";

const load = name => readFileSync("examples/" + name + ".breaded.json", "utf8");
const cli = (name, ...args) => JSON.parse(execFileSync(process.execPath,
  ["dist/cli.js", ...args, "-"], { input: load(name) }));
const templates = checkLibrary(JSON.parse(load("models")));

test("the library inventory, state capture and packaged output work on stdin", () => {
  const [machine, divider, rc] = cli("models", "--models");
  assert.deepEqual([machine.id, machine.version, machine.clock, machine.reset, machine.initial],
    ["Count4", 1, "CLK", "RESET", "00"]);
  assert.deepEqual(divider.pins.map(p => [p.number, p.name]), [[1, "IN"], [2, "GND"], [4, "OUT"]]);
  assert.deepEqual(rc.branches, ["R1", "C1"]);
  const args = ["clock-divider-board", "--capture", "520", "U1.1", "rising"];
  const trace = cli(...args);
  assert.deepEqual(cli(...args), trace);
  assert.deepEqual(trace.diagnostics, []);
  assert.deepEqual(trace.trigger.times, [100, 200, 300, 400, 500]);
  assert.deepEqual(trace.frames.filter(f => f.time % 50 === 10).map(f => [f.time, f.words["U1.State"].binary]),
    [[10, "00"], [110, "01"], [210, "10"], [310, "11"], [360, "00"], [410, "01"], [510, "10"]]);
  const { meter } = cli("clock-divider-board", "--measure", "U2.4", "U2.2", "U2:R1");
  assert.equal(meter.volts, 2.5);
  assert.equal(meter.amps, 0.0025);
  assert.equal(meter.watts, 0.00625);
  const { points } = cli("packaged-filter", "--ac", "U1:C1", "1591.54943", "1591.54943", "1");
  assert.ok(Math.abs(points[0].phase + 45) < 1e-6);
});

test("the three templates save portable chips, keep edits across tabs and block bad versions", () =>
  Effect.runPromise(Effect.gen(function* () {
    const button = name => HtmlLocator.role("button", { name });
    for (const [i, name] of ["Counter", "Divider", "RC filter"].entries()) {
      const ui = yield* HtmlPlay.make(ChipBuilder, { library: emptyLibrary() });
      yield* ui.click(button(name));
      yield* ui.click(button("Save chip"));
      assert.deepEqual(ui.root.emitted[0].chip, templates.chips[i]);
      assert.throws(() => compileChip(templates.chips[i]), /Compare/);
    }
    const ui = yield* HtmlPlay.make(ChipBuilder, { library: templates });
    yield* ui.click(button("Counter"));
    yield* ui.expect(button("Save chip")).toBeDisabled();
    const data = { ...templates.chips[0], id: "MyChip" };
    const field = HtmlLocator.label("Chip definition · JSON");
    yield* ui.type(field, JSON.stringify({ ...data, model: { ...data.model, version: 2 } }));
    yield* ui.expect(button("Save chip")).toBeDisabled();
    yield* ui.type(field, JSON.stringify(data));
    yield* ui.click(button("Gates"));
    yield* ui.click(button("Counter"));
    yield* ui.click(button("Save chip"));
    assert.deepEqual(ui.root.emitted[0].chip, data);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))));

test("a reference cannot install code or select an unregistered revision or pin map", () => {
  const pins = [{ number: 2, role: "output", name: "Y" }, { number: 1, role: "input", name: "A" }];
  const model = { kind: "local", version: 1, key: "Invert", revision: 1 };
  const chip = { id: "U", name: "Local inverter", pins, model };
  let calls = 0;
  const impl = { key: model.key, revision: 1, pins, sample: (_, [a]) => {
    calls++;
    return [a === "1" ? "0" : "1"];
  } };
  const load = m => checkLibrary({ ...emptyLibrary(), chips: [{ ...chip, model: m }] });
  assert.throws(() => load(model), /not installed/);
  for (const change of [{ path: "./example.ts" }, { key: "../example" }, { sample: "run()" }, { version: 2 }]) {
    assert.throws(() => load({ ...model, ...change }));
  }
  assert.throws(() => findLocal(pins, { ...model, revision: 2 }, [impl]), /not installed/);
  assert.throws(() => findLocal(pins, model, [impl, impl]), /Duplicate/);
  assert.throws(() => findLocal(pins.map(p => ({ ...p, number: 3 - p.number })), model, [impl]), /mapping/);
  const selected = findLocal(pins.toReversed(), model, [impl]);
  assert.equal(calls, 0);
  const gates = localGates("U1", selected, p => p);
  const stimulus = [0, 50].map(time => ({ pin: "source", net: "U1.1", time, value: time ? "1" : "0" }));
  const run = () => simulateLogic(gates, stimulus, 100);
  const result = run();
  assert.deepEqual(result, run());
  assert.deepEqual(result.frames.map(f => f.levels["U1.2"]), ["X", "1", "1", "0"]);
  assert.equal(calls, 4);
  const toggle = localGates("U1", { ...impl, sample: prior => [prior?.[0] === "1" ? "0" : "1"] }, p => p);
  const unrelated = { time: 25, net: "other", pin: "external", value: "1" };
  const trace = simulateLogic(toggle, [stimulus[0], unrelated], 100);
  assert.deepEqual(trace.warnings, []);
  assert.equal(trace.frames.at(-1).levels["U1.2"], "1");
  for (const state of [[], ["Z"], ["bad"], new Array(257).fill("0")]) {
    const invalid = localGates("U2", { ...impl, sample: () => state }, p => p);
    assert.throws(() => simulateLogic(invalid, [], 50), /invalid/);
  }
});

test("only simulation can call a registered implementation, once per input change", t => {
  let calls = 0;
  const pins = [{ number: 1, role: "input", name: "A" }, { number: 2, role: "input", name: "B" },
    { number: 4, role: "output", name: "Y" }];
  const local = { key: "TestOnly", revision: 7, pins, sample: (_, inputs) => {
    calls++;
    return [inputs[0]];
  } };
  // The Node test runner isolates each test file. This registration stays
  // in this process and never changes the registry shipped in the build.
  installed.push(local);
  t.after(() => installed.splice(installed.indexOf(local), 1));
  const file = JSON.parse(load("packaged-filter"));
  file.data.symbols[0].part = { id: "V1", kind: "source", volts: 5 };
  file.data.symbols[1].part.chip = { id: "Alias", name: "Buffer", pins,
    model: { kind: "local", version: 1, key: "TestOnly", revision: 7 } };
  const parsed = parseFile(JSON.stringify(file), emptyLibrary());
  const c = compileDrawing(parsed.data);
  assert.equal(calls, 0);
  assert.equal(inspect(c).logic.pins["U1.4"], "1");
  assert.equal(calls, 1);
});

test("locate an internal fault at the visible package", () => {
  const chip = structuredClone(templates.chips[1]);
  chip.model.branches[0] = { id: "L1", kind: "inductor", henries: 0.001, a: "IN", b: "OUT" };
  const c = { parts: [{ id: "V", kind: "source", volts: 5 }, { id: "U", kind: "ic", chip }],
    selection: null, connections: { "V.a": "in", "V.b": "0", "U.1": "in", "U.2": "0", "U.4": "0" } };
  const [issue] = advice(c, inspect(c));
  assert.match(issue.message, /U:L1/);
  assert.deepEqual(issue.parts, ["U"]);
  const missing = { ...c, parts: [c.parts[0], { ...c.parts[1], chip: templates.chips[2] }], connections: { ...c.connections } };
  delete missing.connections["U.2"];
  assert.deepEqual(advice(missing, inspect(missing))[0].parts, ["U"]);
});

test("the pin, wire and bare test point on a divider agree at 2.5 V", () => {
  const { data } = JSON.parse(load("packaged-filter"));
  data.symbols[0].part = { id: "V1", kind: "source", volts: 5 };
  data.symbols[1].part.chip = templates.chips[1];
  data.junctions.push({ id: "J1", at: { x: 620, y: 280 } });
  data.wires.push({ id: "W3", from: "U1.4", to: "J1", bends: [] });
  const c = compileDrawing(data);
  for (const point of ["U1.4", "W3", "J1"]) {
    assert.equal(measure(c, inspect(c), point, "U1.2", "U1:R1", nets(data)).volts, 2.5);
  }
});

test("a resistor network on the clock supply is a passive load", () => {
  const { circuit } = compileBench(JSON.parse(load("clock-board")).data);
  const { parts, connections } = circuit;
  const supply = parts.find(p => p.kind === "source" && !p.pulse).id;
  const ground = connections[supply + ".b"];
  const extra = { ...circuit, parts: [...parts, { id: "Extra", kind: "ic", chip: templates.chips[1] }],
    connections: { ...connections, "Extra.1": ground, "Extra.2": ground, "Extra.4": connections[supply + ".a"] } };
  assert.deepEqual(advanceClock(extra, 1), advanceClock(circuit, 1));
});
