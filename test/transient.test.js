import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inspect } from "../dist/circuit.js";
import { compileDrawing } from "../dist/drawing.js";
import { simulate } from "../dist/transient.js";

function near(actual, expected, tolerance = 1e-9) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `expected ${expected} ± ${tolerance}, got ${actual}`);
}

const ohms = 2000;
const farads = 150e-6;
const tau = ohms * farads;

function loop({ volts = 6, pulse, initial = 0, closed = true } = {}) {
  return {
    selection: null,
    parts: [
      { id: "V1", kind: "source", volts, ...(pulse && { pulse }) },
      { id: "S1", kind: "switch", closed },
      { id: "R1", kind: "resistor", ohms },
      { id: "C1", kind: "capacitor", farads, initial },
    ],
    connections: {
      "V1.a": "p", "V1.b": "0", "S1.a": "p", "S1.b": "in",
      "R1.a": "in", "R1.b": "out", "C1.a": "out", "C1.b": "0",
    },
  };
}

for (const [mode, initial, volts] of [["charging", 0, 6], ["discharging", 4, 0]]) {
  test(`${mode} through five time constants converges to the exponential`, () => {
    const circuit = loop({ initial, volts });
    let previousError = Infinity;
    for (const [perTau, limit] of [[25, 0.008], [50, 0.004], [100, 0.002]]) {
      const dt = tau / perTau;
      const samples = simulate(circuit, dt, 5 * perTau);
      assert.equal(samples.length, 5 * perTau + 1);
      near(samples[0].volts.C1, initial);
      let peak = 0;
      for (const [i, sample] of samples.entries()) {
        assert.equal(sample.tick, i);
        near(sample.time, i * dt, 1e-12);
        const { C1, V1, R1, S1 } = sample.volts;
        near(V1, volts);
        near(S1, 0);
        near(R1 + C1, volts);
        const exact = volts + (initial - volts) * Math.exp(-i / perTau);
        peak = Math.max(peak, Math.abs(C1 - exact) / Math.abs(initial - volts));
        if (i > 0) {
          const change = C1 - samples[i - 1].volts.C1;
          near(farads * change / dt, R1 / ohms, 1e-12);
        }
      }
      assert.ok(peak < previousError && peak <= limit, `dt = τ/${perTau}, peak error ${peak}`);
      previousError = peak;
    }
  });
}

test("opening S1 holds the charge and closing it resumes from that voltage", () => {
  const dt = tau / 100;
  const charged = simulate(loop(), dt, 100).at(-1);
  const held = simulate(loop({ closed: false }), dt, 100, charged);
  assert.equal(held.length, 100);
  for (const { volts } of held) {
    near(volts.C1, charged.volts.C1);
    near(volts.S1, 6 - charged.volts.C1);
    near(volts.R1, 0);
  }
  const resumed = simulate(loop(), dt, 100, held.at(-1)).at(-1);
  assert.equal(resumed.tick, 300);
  near(resumed.volts.C1, simulate(loop(), dt, 200).at(-1).volts.C1);
});

test("with the supply disconnected two capacitors share charge through a resistor", () => {
  const circuit = loop({ closed: false, initial: 5 });
  // The second capacitor's positive terminal is grounded, so its top plate starts at +2 V.
  circuit.parts.push({ id: "C2", kind: "capacitor", farads: 2 * farads, initial: -2 });
  Object.assign(circuit.connections, { "C2.a": "0", "C2.b": "in" });
  const samples = simulate(circuit, tau / 100, 1000);
  near(samples[0].volts.C1, 5);
  near(samples[0].volts.C2, -2);
  for (const { volts } of samples) {
    near(volts.R1, -volts.C2 - volts.C1);
    near(farads * volts.C1 - 2 * farads * volts.C2, farads * (5 + 2 * 2), 1e-12);
  }
  near(samples.at(-1).volts.C1, 3, 1e-5);
  near(samples.at(-1).volts.C2, -3, 1e-5);
});

test("pulse edges change the source immediately and preserve capacitor voltage", () => {
  const circuit = loop({ initial: 1, pulse: { low: -2, period: 0.1, duty: 0.3 } });
  const dt = 0.001;
  const samples = simulate(circuit, dt, 310);
  near(samples[0].volts.C1, 1);
  for (const [i, { volts }] of samples.entries()) {
    near(volts.V1, i % 100 < 30 ? 6 : -2);
    near(volts.R1, volts.V1 - volts.C1);
    if (i > 0) {
      // The level at the start of this interval drove the charge transfer.
      const previous = samples[i - 1].volts;
      near(farads * (volts.C1 - previous.C1) / dt, (previous.V1 - volts.C1) / ohms, 1e-12);
    }
  }
  const batched = simulate(circuit, dt, 0);
  for (const steps of [29, 1, 0, 1, 68, 1, 137, 73]) {
    const next = simulate(circuit, dt, steps, batched.at(-1));
    assert.equal(next.length, steps);
    batched.push(...next);
  }
  assert.deepEqual(batched, samples);
});

test("in DC a capacitor has zero current regardless of its initial voltage", () => {
  const circuit = loop({ initial: -1 });
  circuit.parts.push({ id: "R2", kind: "resistor", ohms: 4000 });
  Object.assign(circuit.connections, { "R2.a": "out", "R2.b": "0" });
  const { diagnostics, measurements } = inspect(circuit);
  assert.deepEqual(diagnostics, []);
  near(measurements.volts.out, 4);
  near(measurements.amps.C1, 0);
  near(measurements.amps.R1, 0.001);
  near(measurements.amps.R2, 0.001);
});

test("bad steps, invalid components and incompatible ideal voltages are rejected", () => {
  for (const dt of [0, -1, NaN, Infinity]) assert.throws(() => simulate(loop(), dt, 1));
  for (const steps of [-1, 1.5, 10001, NaN]) assert.throws(() => simulate(loop(), 0.001, steps));
  for (const duty of [0, 1, 0.305]) {
    const circuit = loop({ pulse: { low: 0, period: 0.1, duty } });
    assert.throws(() => simulate(circuit, 0.001, 1));
  }
  for (const change of [{ farads: 0 }, { farads: -1 }, { initial: Infinity }]) {
    const circuit = loop();
    Object.assign(circuit.parts.at(-1), change);
    assert.throws(() => simulate(circuit, 0.001, 1));
  }
  const shorted = loop();
  shorted.connections["C1.a"] = "p";
  assert.throws(() => simulate(shorted, 0.001, 1));
});

function scope(input, dt = "0.001") {
  return spawnSync(process.execPath, ["dist/cli.js", "--scope", dt, "1000", "-"],
    { input, encoding: "utf8" });
}

test("the scope CLI exports a full cycle of the versioned RC example in SI units", () => {
  const input = readFileSync("examples/rc.breaded.json", "utf8");
  const result = scope(input);
  assert.equal(result.status, 0, result.stderr);
  const { dt, samples } = JSON.parse(result.stdout);
  assert.equal(dt, 0.001);
  assert.equal(samples.length, 1001);
  assert.deepEqual(samples, simulate(compileDrawing(JSON.parse(input).data), dt, 1000));
  const peak = 5 * (1 - Math.exp(-5));
  for (const [i, { tick, time, volts }] of samples.entries()) {
    assert.equal(tick, i);
    near(time, i / 1000, 1e-12);
    near(volts.V1, i < 500 || i === 1000 ? 5 : 0);
    near(volts.S1, 0);
    near(volts.R1 + volts.C1, volts.V1);
    const exact = i <= 500 ? 5 * (1 - Math.exp(-i / 100)) : peak * Math.exp(-(i - 500) / 100);
    near(volts.C1, exact, 0.01);
  }
  const invalid = scope(input, "0.003");
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, "");
  assert.ok(invalid.stderr.trim());
});

test("the scope CLI reads the same voltages from equivalent breadboard strips", () => {
  const { data } = JSON.parse(readFileSync("examples/rc.breaded.json", "utf8"));
  const mount = (id, a, b) => ({
    part: data.symbols.find(s => s.part.id === id).part, a: "B1." + a, b: "B1." + b,
  });
  const board = {
    boards: [{ id: "B1", at: { x: 400, y: 300 }, turn: 0, split: false }],
    parts: [
      mount("V1", "a3", "a11"), mount("S1", "c3", "c5"),
      mount("R1", "e5", "e9"), mount("C1", "c9", "c11"),
    ],
    jumpers: [],
  };
  const result = scope(JSON.stringify({ kind: "board", version: 1, requires: [], data: board }));
  assert.equal(result.status, 0, result.stderr);
  const { dt, samples } = JSON.parse(result.stdout);
  assert.equal(dt, 0.001);
  const expected = simulate(compileDrawing(data), dt, 1000);
  assert.equal(samples.length, expected.length);
  for (const [i, sample] of samples.entries()) {
    assert.equal(sample.tick, i);
    near(sample.time, expected[i].time);
    for (const id of ["V1", "S1", "R1", "C1"]) near(sample.volts[id], expected[i].volts[id]);
  }
});
