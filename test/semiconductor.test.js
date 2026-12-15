import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { inspect } from "../dist/circuit.js";
import { compileDrawing } from "../dist/drawing.js";
import { readDrawing } from "../dist/portable.js";
import { simulate } from "../dist/transient.js";

const dt = 10e-6;
const steps = 1000;
const thermal = 0.0258649;
const analytical = { volts: 1e-7, amps: 1e-10 };
const spice = { volts: 1e-5, amps: 1e-8 };

function near(actual, expected, tolerance, label) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected} ± ${tolerance}, got ${actual}`);
}

// Independent scalar load-line calculations. See docs/semiconductor-reference.md.
function bisect(lo, hi, imbalance) {
  assert.ok(imbalance(lo) <= 0 && imbalance(hi) >= 0);
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (imbalance(mid) < 0) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function rectifier(input) {
  const output = bisect(-5, 5, v => v / 1000 - 1e-12 * Math.expm1((input - v) / (1.5 * thermal)));
  return { input, output, current: output / 1000 };
}

function npn(input, rc, rb) {
  const junction = v => 1e-14 * Math.expm1(v / thermal);
  // First balance the collector for a given base voltage, then balance the base.
  const collector = b => bisect(0, 5, c => junction(b) - 2 * junction(b - c) - (5 - c) / rc);
  const base = bisect(0, 1, b => junction(b) / 100 + junction(b - collector(b)) - (input - b) / rb);
  const output = collector(base);
  return { input, output, current: (5 - output) / rc, base, baseCurrent: (input - base) / rb };
}

function example(name) {
  const json = readFileSync(`examples/${name}.breaded.json`, "utf8");
  return compileDrawing(readDrawing(JSON.parse(json)).data);
}

function checkDC(circuit, expected, tolerance) {
  const { diagnostics, measurements } = inspect(circuit);
  assert.deepEqual(diagnostics, []);
  const { volts, amps } = measurements;
  const at = pin => volts[circuit.connections[pin]];
  const { input, output, current, base, baseCurrent } = expected;
  near(at("V1.b"), 0, tolerance.volts, "ground");
  near(amps.V1, -current, tolerance.amps, "rail current");
  near(amps.R1, current, tolerance.amps, "load current");
  if (base === undefined) {
    near(at("D1.a"), input, tolerance.volts, "anode");
    near(at("D1.b"), output, tolerance.volts, "cathode");
    near(amps.D1, current, tolerance.amps, "diode current");
  } else {
    near(at("V2.a"), input, tolerance.volts, "drive");
    near(at("Q1.a"), output, tolerance.volts, "collector");
    near(at("Q1.b"), 0, tolerance.volts, "emitter");
    near(at("Q1.base"), base, tolerance.volts, "base");
    near(amps.Q1, current, tolerance.amps, "collector current");
    near(amps["Q1.base"], baseCurrent, tolerance.amps, "base current");
    near(amps.V2, -baseCurrent, tolerance.amps, "drive current");
  }
}

function ngspice(name) {
  const cwd = mkdtempSync(join(tmpdir(), "breaded-spice-"));
  try {
    execFileSync("ngspice", ["-n", "-b", resolve(`test/reference/${name}.cir`)], { cwd, timeout: 30000 });
    const rows = file => readFileSync(join(cwd, file), "utf8").trim().split(/\r?\n/)
      .map(line => line.trim().split(/\s+/).map(Number));
    const dc = rows("dc.dat");
    assert.equal(dc.length, 1);
    assert.equal(dc[0].length, name === "rectifier" ? 4 : 6);
    // wrdata puts the plot scale first. Source currents enter the positive terminal.
    const [, input, output, rail, base, drive] = dc[0];
    return {
      point: { input, output, current: -rail, base, baseCurrent: -drive },
      trace: rows("trace.dat"),
    };
  } finally {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
}

test("the diode conducts progressively and retains signed reverse leakage", () => {
  const circuit = example("rectifier");
  for (const volts of [-2, 0, 0.5, 1, 2]) {
    const parts = circuit.parts.map(p => p.id === "V1" ? { ...p, volts } : p);
    const tolerance = volts < 0 ? { ...analytical, amps: 1e-14 } : analytical;
    checkDC({ ...circuit, parts }, rectifier(volts), tolerance);
  }
});

for (const [name, high, low] of [
  ["rectifier", rectifier(5), rectifier(-5)],
  ["switch", npn(5, 1000, 10000), npn(0, 1000, 10000)],
  ["amplifier", npn(2.7, 2000, 100000), npn(2.5, 2000, 100000)],
]) {
  const source = name === "rectifier" ? "V1" : "V2";
  const load = name === "rectifier" ? "R1" : "Q1";

  test(`${name} matches the load lines at both levels and throughout one period`, () => {
    const circuit = example(name);
    checkDC(circuit, high, analytical);
    const parts = circuit.parts.map(p => p.id === source ? { ...p, volts: low.input } : p);
    checkDC({ ...circuit, parts }, low, analytical);
    const samples = simulate(circuit, dt, steps);
    assert.equal(samples.length, steps + 1);
    for (const [i, { tick, time, volts }] of samples.entries()) {
      const { input, output, base } = i % steps < steps / 2 ? high : low;
      assert.equal(tick, i);
      near(time, i * dt, 1e-12, "time");
      near(volts[source], input, analytical.volts, `drive at tick ${i}`);
      near(volts[load], output, analytical.volts, `output at tick ${i}`);
      if (base === undefined) near(volts.D1, input - output, analytical.volts, "diode drop");
      else near(volts.R2, input - base, analytical.volts, "base resistor drop");
    }
  });

  if (process.env.BREADED_NGSPICE === "1") test(`${name} DC and scope agree with ngspice`, () => {
    const circuit = example(name);
    const { point, trace } = ngspice(name);
    checkDC(circuit, point, spice);
    const samples = simulate(circuit, dt, steps);
    assert.equal(trace.length, steps + 1);
    for (const [i, [time, input, output]] of trace.entries()) {
      const sample = samples[i];
      near(sample.time, time, 1e-12, "ngspice time");
      // The reference starts a 1 µs transition where Breaded jumps immediately.
      if (i === 500 || i === 1000) continue;
      near(sample.volts[source], input, spice.volts, `ngspice drive at tick ${i}`);
      near(sample.volts[load], output, spice.volts, `ngspice output at tick ${i}`);
    }
  });
}

test("the scope CLI exports the amplifier's complete inverted waveform", () => {
  const input = readFileSync("examples/amplifier.breaded.json", "utf8");
  const result = execFileSync(process.execPath,
    ["dist/cli.js", "--scope", String(dt), String(steps), "-"], { input, encoding: "utf8" });
  assert.deepEqual(JSON.parse(result), { dt, samples: simulate(example("amplifier"), dt, steps) });
});
