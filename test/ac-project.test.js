import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { frequencyResponse } from "../dist/ac.js";
import { advice } from "../dist/advice.js";
import { analyzeBench } from "../dist/bench.js";
import { inspect } from "../dist/circuit.js";
import { fromBoard } from "../dist/convert.js";
import { compileDrawing } from "../dist/drawing.js";
import { idle, playback } from "../dist/playback.js";
import { readBoard, readDrawing } from "../dist/portable.js";
import { simulate } from "../dist/transient.js";

const example = name => JSON.parse(readFileSync(new URL("../examples/ac-" + name + ".breaded.json", import.meta.url)));
const peak = 1 / (2 * Math.PI * 0.0001);
const at = (file, output) => JSON.parse(execFileSync(process.execPath,
  ["dist/cli.js", "--ac", output, String(peak), String(peak), "1", "-"], { input: JSON.stringify(file) })).points[0];

test("saved filters reproduce the half-power point and resonance through the CLI", () => {
  const rc = at(example("rc"), "C1");
  assert.ok(Math.abs(rc.volts - Math.SQRT1_2) < 1e-10);
  assert.ok(Math.abs(rc.phase + 45) < 1e-9);
  const rlc = at(example("rlc"), "R1");
  assert.ok(Math.abs(rlc.volts - 1) < 1e-10);
  assert.ok(Math.abs(rlc.phase) < 1e-9);
  assert.deepEqual(at(example("rlc-board"), "R1"), rlc);
});

test("RLC wiring, conversion and original schematic agree across the full sweep and transient", () => {
  const bench = readBoard(example("rlc-board")).data;
  const original = compileDrawing(readDrawing(example("rlc")).data);
  const response = c => frequencyResponse(c, "R1", 10, 100000, 161);
  for (const c of [analyzeBench(bench).circuit, compileDrawing(fromBoard(bench))]) {
    assert.deepEqual(response(c), response(original));
    assert.deepEqual(simulate(c, 1e-5, 100), simulate(original, 1e-5, 100));
  }
});

test("a lone function generator still has a voltage trace", () => {
  const drive = example("rc").data.symbols[0].part;
  const circuit = { parts: [drive], connections: { "V1.a": "a", "V1.b": "b" }, selection: null };
  const open = playback(circuit, idle, { _tag: "Open" });
  assert.equal(open.error, "");
  assert.equal(open.trace, "V1");
  assert.equal(open.samples[0].volts[open.trace], 0);
});

test("the scope approaches the AC peak at resonance with the default time step", () => {
  const file = example("rlc");
  file.data.symbols[0].part.generator.hz = peak;
  const c = compileDrawing(readDrawing(file).data);
  const { dt } = playback(c, idle, { _tag: "Open" });
  const samples = simulate(c, dt, 1000);
  const last = samples.slice(-100);
  const amplitude = Math.sqrt(2 * last.reduce((sum, s) => sum + s.volts.R1 ** 2, 0) / last.length);
  assert.ok(Math.abs(amplitude - 1) < 0.005, String(amplitude));
  assert.deepEqual(simulate(c, dt, 500, samples[500]), samples.slice(501));
});

test("the linear and semiconductor integrators sample a continuous input at the same instant", () => {
  const c = compileDrawing(readDrawing(example("rc")).data);
  const diode = { id: "D1", kind: "diode", damaged: true, saturation: 1e-12, ideality: 1.5, limit: 0.02 };
  const augmented = { ...c, parts: [...c.parts, diode],
    connections: { ...c.connections, "D1.a": c.connections["V1.a"], "D1.b": c.connections["V1.b"] } };
  const baseline = simulate(c, 1e-5, 200);
  for (const s of simulate(augmented, 1e-5, 200)) assert.ok(Math.abs(s.volts.C1 - baseline[s.tick].volts.C1) < 1e-7);
});

test("series coils share edge voltage by inductance and keep current across a pause", () => {
  const c = { selection: null, parts: [
    { kind: "source", id: "V", volts: 4, pulse: { low: 0, period: 0.002, duty: 0.5 } },
    { kind: "inductor", id: "A", henries: 0.01 }, { kind: "inductor", id: "B", henries: 0.03 },
    { kind: "resistor", id: "R", ohms: 20 },
  ], connections: { "V.a": "a", "V.b": "0", "A.a": "a", "A.b": "x", "B.a": "out", "B.b": "x", "R.a": "out", "R.b": "0" } };
  const all = simulate(c, 1e-5, 200);
  assert.ok(Math.abs(all[0].volts.A - 1) < 1e-12);
  assert.ok(Math.abs(all[0].volts.B + 3) < 1e-12);
  assert.deepEqual(simulate(c, 1e-5, 100, all[100]), all.slice(101));
  for (const s of all) assert.ok(Math.abs(s.amps.A + s.amps.B) < 1e-12);
  const parallel = { ...c, connections: { ...c.connections, "A.b": "out", "B.b": "a" } };
  const [note] = advice(parallel, inspect(parallel));
  assert.equal(note.title, "Inductor loop");
  assert.deepEqual(note.parts.sort(), ["A", "B"]);
});
