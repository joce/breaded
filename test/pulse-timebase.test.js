import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileDrawing } from "../dist/drawing.js";
import { Control as C, compatibleStep, idle, playback, sweep, timeStep } from "../dist/playback.js";
import { readDrawing } from "../dist/portable.js";
import { simulate } from "../dist/transient.js";

const file = JSON.parse(readFileSync("examples/rc.breaded.json", "utf8"));
const period = 16.666667 / 1000;
file.data.symbols.find(s => s.part.id === "V1").part.pulse.period = period;
const circuit = compileDrawing(readDrawing(file).data);
const run = (model, ...actions) => actions.reduce((m, action) => playback(circuit, m, action), model);

test("the charging capacitor opens at a usable time base for a 16.666667 ms pulse", () => {
  const open = run(idle, C.Open());
  assert.equal(open.error, "");
  assert.equal(open.dt, timeStep(circuit));
  const half = Math.round(period / (2 * open.dt));
  assert.ok(half >= 1 && 2 * half <= sweep);
  const trace = run(open, C.Step(), C.Run(), C.Frame({ ms: 5000 }));
  assert.equal(trace.error, "");
  assert.equal(trace.samples.length, sweep + 1);
  const { samples } = trace;
  assert.ok(Math.abs(samples[2 * half].time - period) < 1e-15);
  assert.equal(samples[half - 1].volts.V1, 5);
  assert.equal(samples[half].volts.V1, 0);
  assert.equal(samples[2 * half - 1].volts.V1, 0);
  assert.equal(samples[2 * half].volts.V1, 5);
  assert.ok(samples[half].volts.C1 > samples[2 * half].volts.C1);
});

test("selecting 1 ns still rejects a pulse with a half-cycle of 8,333,333.5 ns", () => {
  const dt = 1e-9;
  assert.throws(() => simulate(circuit, dt, 1), /whole steps/i);
  const invalid = run(idle, C.Open(), C.Timebase({ dt }), C.Run());
  assert.match(invalid.error, /whole steps/i);
  assert.equal(invalid.running, false);
  assert.equal(invalid.samples.length, 0);
  const corrected = run(invalid, C.Timebase({ dt: period / 100 }), C.Step());
  assert.equal(corrected.error, "");
  assert.equal(corrected.samples.at(-1).time, period / 100);
});

test("an unrepresentable phase has no Auto scale and a non-half duty can get one", () => {
  const edited = structuredClone(circuit);
  const pulse = edited.parts.find(p => p.id === "V1").pulse;
  pulse.duty = 0.305;
  const step = compatibleStep(edited);
  assert.ok(step > 0);
  assert.doesNotThrow(() => simulate(edited, step, 2));
  pulse.period = 0.02;
  pulse.duty = 0.0001;
  const narrow = compatibleStep(edited);
  assert.ok(narrow * sweep >= pulse.period * pulse.duty);
  assert.ok(simulate(edited, narrow, sweep).some(s => s.volts.V1 === 0));
  pulse.period = 2e-9;
  pulse.duty = 0.25;
  assert.equal(compatibleStep(edited), undefined);
});
