import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { inspect } from "../dist/circuit.js";
import { analyzeBench, occupiedHoles } from "../dist/bench.js";
import { fromBoard } from "../dist/convert.js";
import { logicTrace } from "../dist/digital.js";
import { checkDrawing, compileDrawing, remove, terminal } from "../dist/drawing.js";
import { readBoard, readDrawing } from "../dist/portable.js";
import { measure } from "../dist/measure.js";
import { packagePins } from "../dist/packages.js";

const example = (suffix = "") => readFileSync("examples/nand" + suffix + ".breaded.json", "utf8");
const bench = readBoard(JSON.parse(example("-board"))).data;
const hand = readDrawing(JSON.parse(example())).data;
const copy = checkDrawing(JSON.parse(JSON.stringify(fromBoard(bench))));
const circuits = [compileDrawing(hand), analyzeBench(bench).circuit, compileDrawing(copy)];
const configure = (circuit, id, patch) => ({ ...circuit, parts: circuit.parts.map(p => p.id === id ? { ...p, ...patch } : p) });

test("N-package labels match TI SDLS025D, including the reversed input order after pin 7", () => {
  assert.deepEqual(packagePins({ id: "U1", kind: "ic", chip: "74LS00" }).map(p => p.name),
    ["1A", "1B", "1Y", "2A", "2B", "2Y", "GND", "3Y", "3B", "3A", "4Y", "4B", "4A", "VCC"]);
});

test("an output shorted to its own input rail is diagnosed even when the output starts unknown", () => {
  const circuit = circuits[0];
  const connections = { ...circuit.connections, "U1.6": circuit.connections["U1.7"] };
  const report = inspect({ ...circuit, connections });
  assert.ok(report.diagnostics.some(d => d.pin === "U1.6" && d.message.includes("supply rail")));
  assert.equal(report.measurements, null);
});

test("a low 74LS00 output sinks current through the LED until S1 pulls pin 2 low", () => {
  for (const original of circuits) {
    for (const closed of [false, true]) {
      const circuit = configure(original, "S1", { closed });
      const report = inspect(circuit);
      assert.deepEqual(report.diagnostics, []);
      const { pins } = report.logic;
      assert.equal(pins["U1.1"], "1");
      assert.equal(pins["U1.2"], closed ? "0" : "1");
      assert.equal(pins["U1.3"], closed ? "1" : "0");
      const { volts, amps } = measure(circuit, report, "U1.3", "U1.7", "D1");
      assert.equal(volts, closed ? 3.4 : 0.35);
      assert.ok(Math.abs(amps - (closed ? 0 : (5 - 2 - 0.35) / 1000)) < 1e-12);
      assert.equal(report.measurements.amps.R1, amps);
      assert.equal(report.measurements.amps["U1.3"], amps);
      assert.ok(Math.abs(report.measurements.amps.S1 - (closed ? 0.0005 : 0)) < 1e-12);
      assert.equal(measure(circuit, report, "U1.6", "U1.7", "D1").volts, 3.4);
    }
  }
});

test("a low output warns at the chip's sink limit even with the LED below its own limit", () => {
  const report = inspect(configure(circuits[0], "R1", { ohms: 220 }));
  assert.deepEqual(report.diagnostics.map(d => [d.code, d.pin]), [["Overcurrent", "U1.3"]]);
});

test("numbered IC terminals remain distinct on the copy, after rotation, and during deletion", () => {
  const u = copy.symbols.find(p => p.part.id === "U1");
  assert.deepEqual(u.origin.holes, occupiedHoles(bench.parts.find(p => p.part.id === "U1")));
  for (let turn = 0; turn < 4; turn++) {
    const points = u.origin.holes.map((_, i) => terminal({ ...u, turn }, String(i + 1)));
    assert.equal(new Set(points.map(p => JSON.stringify(p))).size, 14);
  }
  const without = checkDrawing(remove(copy, "U1"));
  assert.ok(!without.wires.some(w => [w.from, w.to].some(p => p.startsWith("U1."))));
  assert.throws(() => checkDrawing({ ...copy, wires: [...copy.wires, { id: "Bad", from: "U1.15", to: "J1", bends: [] }] }));
});

test("both CLI paths and the editable copy reproduce the same event trace", () => {
  const trace = logicTrace(circuits[2], 110);
  assert.deepEqual(trace.frames.map(f => [f.time, f.pins["U1.3"]]), [[0, "X"], [9, "X"], [10, "0"],
    [50, "0"], [59, "1"], [100, "1"], [110, "0"]]);
  for (const input of [example(), example("-board")]) {
    const result = execFileSync(process.execPath, ["dist/cli.js", "--logic", "110", "-"], { input, encoding: "utf8" });
    assert.deepEqual(JSON.parse(result), trace);
  }
  assert.throws(() => logicTrace(circuits[0], -1), /nonnegative/);
  assert.throws(() => logicTrace(circuits[0], 1e9), /edges/);
  assert.throws(() => logicTrace(configure(circuits[0], "V2", { pulse: { low: 0, period: 1e-9, duty: 0.5 } }), 10), /1 ns/);
});

test("the meter does not treat an ambiguous input as a known output voltage", () => {
  const circuit = configure(circuits[0], "V2", { volts: 1.5 });
  const report = inspect(circuit);
  assert.equal(report.logic.pins["U1.3"], "X");
  assert.equal(measure(circuit, report, "U1.3", "U1.7", "D1").volts, null);
  assert.equal(measure(circuit, report, "U1.3", "U1.7", "D1").amps, null);
});

test("a passive link between logic stages cannot silently report the pull-up as the input", () => {
  const circuit = circuits[0];
  const linked = {
    ...circuit, parts: [...circuit.parts, { id: "R3", kind: "resistor", ohms: 1000 }],
    connections: { ...circuit.connections, "U1.4": "tap", "R3.a": circuit.connections["U1.3"],
      "R3.b": "tap", "R2.b": "tap", "U1.2": circuit.connections["U1.14"] },
  };
  assert.match(inspect(linked).diagnostics[0].message, /U1.4.*direct wire/);
  assert.throws(() => logicTrace(linked, 100), /through a load/);
});

test("a runaway oscillator never returns an incomplete waveform as if it reached the cursor", () => {
  const circuit = circuits[0];
  const ring = { ...circuit, connections: { ...circuit.connections,
    "U1.1": "loop", "U1.3": "loop", "U1.2": "enable", "U1.6": "enable",
    "U1.4": circuit.connections["V2.a"], "U1.5": circuit.connections["V1.a"] } };
  const oscillator = configure(ring, "V2", { pulse: { low: 0, period: 0.001, duty: 0.5 } });
  assert.throws(() => logicTrace(oscillator, 1_000_000), /Trace stopped.*Unstable feedback/);
});

test("an unpowered chip on a strip named constructor remains high impedance", () => {
  const report = inspect({ parts: [{ id: "U1", kind: "ic", chip: "74LS00" }], selection: null,
    connections: { "U1.3": "constructor", "U1.1": "toString" } });
  assert.equal(report.logic.pins["U1.3"], "Z");
  assert.equal(report.logic.pins["U1.1"], "Z");
});
