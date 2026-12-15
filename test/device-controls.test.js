import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Effect } from "effect";
import { advice } from "../dist/advice.js";
import { analyzeBench, checkBench } from "../dist/bench.js";
import { edit, inspect } from "../dist/circuit.js";
import { fromBoard } from "../dist/convert.js";
import { checkDrawing, compileDrawing, path, position, remove } from "../dist/drawing.js";
import { measure } from "../dist/measure.js";
import { simulate } from "../dist/transient.js";
import { Action, start, updateSketch } from "../dist/sketch.js";
import { Control, playback, idle } from "../dist/playback.js";

const read = name => checkDrawing(JSON.parse(readFileSync("examples/" + name + ".breaded.json", "utf8")).data);
const configure = (circuit, id, patch) => Effect.runSync(edit(circuit, [
  { _tag: "Configure", part: { ...circuit.parts.find(p => p.id === id), ...patch } },
]));
const amps = circuit => inspect(circuit).measurements.amps;
const near = (actual, expected, error = 1e-9) => assert.ok(Math.abs(actual - expected) < error, actual + " vs " + expected);

test("base pins validate, remain wired on rotation and leave with their owner", () => {
  const drawing = read("switch");
  const circuit = compileDrawing(drawing);
  assert.deepEqual(position(drawing, "Q1.base"), { x: 400, y: 400 });
  const rotated = updateSketch({ ...start(drawing), selected: "Q1" }, Action.Rotate());
  assert.deepEqual(position(rotated.drawing, "Q1.base"), { x: 340, y: 460 });
  assert.deepEqual(compileDrawing(rotated.drawing), circuit);
  assert.ok(!remove(drawing, "Q1").wires.some(w => w.to === "Q1.base"));
  const disconnected = Effect.runSync(edit(circuit, [{ _tag: "Disconnect", pin: "Q1.base" }]));
  assert.ok(inspect(disconnected).diagnostics.some(d => d.pin === "Q1.base"));
  assert.deepEqual(advice(disconnected, inspect(disconnected))[0].parts, ["Q1", "R2"]);
  const removed = Effect.runSync(edit(circuit, [{ _tag: "Remove", id: "Q1" }]));
  assert.ok(!Object.keys(removed.connections).some(p => p.startsWith("Q1.")));
  assert.throws(() => Effect.runSync(edit(circuit, [{ _tag: "Wire", pin: "R1.base", net: "x" }])));
});

test("three-terminal power includes the base and balances both supplies", () => {
  const circuit = compileDrawing(read("switch"));
  const report = inspect(circuit);
  const meter = id => measure(circuit, report, id + ".a", id + ".b", id);
  const base = measure(circuit, report, "Q1.base", "Q1.b", "Q1");
  near(base.volts, 0.70003, 1e-5);
  near(base.watts, meter("Q1").volts * base.amps + base.volts * report.measurements.amps["Q1.base"]);
  near(circuit.parts.reduce((sum, p) => sum + meter(p.id).watts, 0), 0);
});

test("a mounted transistor retains all connections and probe values in the schematic copy", () => {
  const circuit = compileDrawing(read("amplifier"));
  const holes = { V1: ["a3", "a11"], V2: ["b6", "b11"], R1: ["c3", "c9"], R2: ["d6", "d10"], Q1: ["e9", "e11"] };
  const bench = checkBench({
    boards: [{ id: "B1", split: false, turn: 0, at: { x: 0, y: 0 } }], jumpers: [],
    parts: circuit.parts.map(part => ({ part, a: "B1." + holes[part.id][0], b: "B1." + holes[part.id][1] })),
  });
  const board = analyzeBench(bench);
  const drawing = checkDrawing(fromBoard(bench));
  assert.equal(drawing.symbols.find(s => s.part.id === "Q1").origin.base, "B1.e10");
  const copy = compileDrawing(drawing);
  const meter = measure(board.circuit, board.report, "B1.c10", "Q1.b", "Q1", board.holes);
  near(meter.volts, 0.67339, 1e-5);
  near(meter.amps, amps(circuit).Q1);
  near(meter.amps, amps(copy).Q1);
});

test("resistor tolerance corners affect measured and transient voltages", () => {
  const nominal = compileDrawing(read("amplifier"));
  const high = configure(nominal, "R1", { deviation: 0.05 });
  const low = configure(nominal, "R1", { deviation: -0.05 });
  const output = c => measure(c, inspect(c), "Q1.a", "Q1.b", "Q1").volts;
  assert.ok(output(high) < output(nominal) && output(nominal) < output(low));
  near(simulate(high, 1e-5, 1)[1].volts.Q1, output(high));
  assert.throws(() => configure(nominal, "R1", { deviation: -1 }));
});

test("overloads warn without altering a device until a reversible failure is requested", () => {
  for (const [name, id] of [["rectifier", "D1"], ["switch", "Q1"]]) {
    const circuit = configure(compileDrawing(read(name)), id, { limit: 0.001 });
    const report = inspect(circuit);
    assert.ok(report.diagnostics.some(d => d.code === "Overcurrent" && d.part === id));
    assert.ok(advice(circuit, report).some(note => note.parts.includes(id)));
    assert.ok(amps(circuit)[id] > 0.004);
    const failed = configure(circuit, id, { damaged: true });
    near(amps(failed)[id], 0);
    assert.ok(advice(failed, inspect(failed)).some(note => note.message.includes("Repair")));
    near(amps(configure(failed, id, { damaged: false }))[id], amps(circuit)[id]);
  }
});

test("a direct high forward voltage fails explicitly and can be corrected", () => {
  const valid = compileDrawing(read("rectifier"));
  const broken = { ...valid, connections: { ...valid.connections, "D1.b": valid.connections["V1.b"] } };
  const report = inspect(broken);
  assert.equal(report.measurements, null);
  assert.match(advice(broken, report)[0].message, /converge.*D1.*series resistor/);
  assert.ok(inspect(valid).measurements);
});

test("the amplifier scope aligns with both pulse edges at its default time base", () => {
  const circuit = compileDrawing(read("amplifier"));
  const m = [Control.Open(), Control.Run(), Control.Frame({ ms: 5000 })].reduce((m, action) => playback(circuit, m, action), idle);
  assert.equal(m.trace, "Q1");
  assert.equal(m.samples.length, 1001);
  assert.equal(m.samples[499].volts.V2, 2.7);
  assert.equal(m.samples[500].volts.V2, 2.5);
  near(m.samples[500].volts.Q1, 1.341475, 1e-5);
  near(m.samples[1000].volts.Q1, m.samples[0].volts.Q1);
});

test("an isolated base junction in a schematic copy stays clear of every unrelated track", () => {
  const circuit = compileDrawing(read("switch"));
  const drawing = fromBoard({ boards: [{ id: "B1", split: false, at: { x: 0, y: 0 }, turn: 0 }], jumpers: [],
    parts: ["V1", "Q1"].map((id, i) => ({ part: circuit.parts.find(p => p.id === id),
      a: i ? "B1.b3" : "B1.a3", b: i ? "B1.b5" : "B1.a5" })),
  });
  const single = drawing.junctions.find(j => j.strip);
  for (const wire of drawing.wires) {
    if (wire.to === single.id || wire.from === single.id) continue;
    const [a, b] = path(drawing, wire);
    const { x, y } = single.at;
    assert.ok((x - a.x) * (x - b.x) > 0 || (y - a.y) * (y - b.y) > 0);
  }
});

test("a floating resistor points to that resistor, without claiming the diode is faulty", () => {
  const circuit = compileDrawing(read("rectifier"));
  circuit.parts.push({ id: "R2", kind: "resistor", ohms: 1000 });
  Object.assign(circuit.connections, { "R2.a": "left", "R2.b": "right" });
  const [note] = advice(circuit, inspect(circuit));
  assert.match(note.title, /floating/i);
  assert.deepEqual(note.parts, ["R2"]);
});

test("exactly rated current does not trigger an overload and the negative half cycle is monitored", () => {
  const nominal = compileDrawing(read("rectifier"));
  const limit = (5 - 1.5 * 0.0258649 * Math.log1p(0.02 / 1e-12)) / 0.02;
  assert.deepEqual(inspect(configure(nominal, "R1", { ohms: limit })).diagnostics, []);
  const reversed = configure(nominal, "D1", { limit: 0.001 });
  const n = reversed.connections;
  [n["D1.a"], n["D1.b"]] = [n["D1.b"], n["D1.a"]];
  assert.deepEqual(inspect(reversed).diagnostics, []);
  const samples = simulate(reversed, 1e-5, 1000);
  assert.equal(samples[499].overloads, undefined);
  assert.deepEqual(samples[500].overloads, ["D1"]);
  assert.equal(samples[1000].overloads, undefined);
});

test("a transistor switch can drive an LED through a collector resistor", () => {
  const circuit = compileDrawing(read("switch"));
  circuit.parts.push({ kind: "led", id: "D1", drop: 2 });
  const n = circuit.connections;
  n["D1.a"] = n["R1.b"];
  n["Q1.a"] = n["D1.b"] = "collector";
  const current = amps(circuit);
  near(current.D1, current.Q1);
  near(current.D1, 0.002942, 1e-6);
  const samples = simulate(circuit, 1e-5, 500);
  near(samples[0].volts.D1, 2);
  near(samples[500].volts.R1, 0);
});

test("a rectifier charging a capacitor through 100 Ω conserves current and can resume", () => {
  const circuit = compileDrawing(read("rectifier"));
  circuit.parts.push({ id: "R2", kind: "resistor", ohms: 100 }, { id: "C1", kind: "capacitor", farads: 1e-6, initial: 0 });
  const n = circuit.connections;
  n["R2.a"] = n["D1.b"] = "series";
  n["R2.b"] = n["C1.a"] = n["R1.a"];
  n["C1.b"] = n["R1.b"];
  const dt = 1e-5;
  const samples = simulate(circuit, dt, 650);
  for (let i = 1; i < samples.length; i++) {
    if (i === 500) continue;
    const { C1, R1, R2 } = samples[i].volts;
    near(C1, R1);
    near((C1 - samples[i - 1].volts.C1) * 1e-6 / dt, R2 / 100 - R1 / 1000);
  }
  assert.deepEqual(simulate(circuit, dt, 151, samples[499]), samples.slice(500));
});
