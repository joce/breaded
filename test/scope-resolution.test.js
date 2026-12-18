import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileDrawing } from "../dist/drawing.js";
import { Control as C, idle, playback } from "../dist/playback.js";
import { readDrawing } from "../dist/portable.js";
import { simulate } from "../dist/transient.js";

const file = JSON.parse(readFileSync("examples/ac-rlc.breaded.json", "utf8"));
const original = compileDrawing(readDrawing(file).data);
const charged = {
  ...original,
  parts: original.parts.map(p => p.id === "C1" ? { ...p, farads: 1e-9, initial: 10 } : p),
};

function near(actual, expected, tolerance) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${expected} ± ${tolerance}, got ${actual}`);
}

test("the fast RLC transient gives consistent C1 voltage and L1 current at 20 µs across time bases", () => {
  // The LC period is about 19.87 µs even though the generator period is 1 ms.
  const fine = simulate(charged, 0.1e-6, 200).at(-1);
  // A further refinement to 10 ns gives 9.91947 V and −128.00 µA.
  near(fine.volts.C1, 9.92, 0.01);
  near(fine.amps.L1, -128e-6, 5e-6);
  for (const [dt, tick] of [[10e-6, 2], [1e-6, 20]]) {
    const sample = simulate(charged, dt, tick).at(-1);
    near(sample.time, fine.time, 1e-18);
    near(sample.volts.V1, Math.sin(2 * Math.PI * 1000 * fine.time), 1e-12);
    near(sample.volts.C1, fine.volts.C1, 0.03);
    near(sample.amps.L1, fine.amps.L1, 20e-6);
  }
});

test("stepping and resuming a fast RLC sweep preserve the selected sample grid and stored state", () => {
  const dt = 10e-6;
  const full = simulate(charged, dt, 10);
  const stepped = [C.Open(), C.Timebase({ dt }), C.Step(), C.Step()]
    .reduce((m, action) => playback(charged, m, action), idle);
  assert.equal(stepped.error, "");
  assert.deepEqual(stepped.samples, full.slice(0, 3));
  const saved = JSON.parse(JSON.stringify(stepped.samples.at(-1)));
  assert.deepEqual(simulate(charged, dt, 8, saved), full.slice(3));
  assert.equal(full.length, 11);
  for (const [i, sample] of full.entries()) {
    assert.equal(sample.tick, i);
    assert.equal(sample.time, i * dt);
  }
});

test("the original RLC example still opens at 100 samples per generator cycle", () => {
  const open = playback(original, idle, C.Open());
  assert.equal(open.error, "");
  assert.equal(open.dt, 10e-6);
  const samples = simulate(original, open.dt, 100);
  near(samples[25].volts.V1, 1, 1e-12);
  near(samples[75].volts.V1, -1, 1e-12);
});

test("an LC sweep opens fine enough to see ringing and rejects excessive work", () => {
  const open = playback(charged, idle, C.Open());
  assert.equal(open.error, "");
  assert.ok(open.dt <= 1e-6);
  assert.throws(() => simulate(charged, 40e-6, 1), /resolve the LC transient/);
  const fast = structuredClone(charged);
  fast.parts.find(p => p.id === "L1").henries = 1e-9;
  fast.parts.find(p => p.id === "C1").farads = 1e-12;
  assert.match(playback(fast, idle, C.Open()).error, /minimum 1 ns/);
});
