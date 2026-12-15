import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { frequencyResponse } from "../dist/ac.js";

const source = { kind: "source", id: "V1", volts: 0.75, generator: { wave: "sine", hz: 1000, amplitude: 2 } };
const resistor = (id, ohms) => ({ kind: "resistor", id, ohms });
const capacitor = farads => ({ kind: "capacitor", id: "C1", farads, initial: 0 });
const inductor = henries => ({ kind: "inductor", id: "L1", henries });

function network(...branches) {
  const connections = {};
  const parts = branches.map(([part, a, b]) => {
    connections[part.id + ".a"] = a;
    connections[part.id + ".b"] = b;
    return part;
  });
  return { parts, connections, selection: null };
}

const input = [source, "in", "gnd"];
const rc = network(input, [resistor("R1", 1000), "in", "out"], [capacitor(100e-9), "out", "gnd"]);
const rlc = network(input, [inductor(0.01), "in", "mid"], [capacitor(1e-6), "mid", "out"],
  [resistor("R1", 20), "out", "gnd"]);
const at = (circuit, output, hz = 1000) => frequencyResponse(circuit, output, hz, hz, 1).points[0];

function near(actual, expected, tolerance, label) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `${label}: expected ${expected} ± ${tolerance}, got ${actual}`);
}

function check(point, gain, phase, amplitude = 2, tolerance = 1e-8) {
  near(point.gain, gain, tolerance, `gain at ${point.hz} Hz`);
  near(point.volts, amplitude * gain, tolerance, `peak volts at ${point.hz} Hz`);
  near(point.db, 20 * Math.log10(gain), tolerance, `dB at ${point.hz} Hz`);
  near(point.phase, phase, tolerance * 10, `degrees at ${point.hz} Hz`);
}

function ngspice(name) {
  const cwd = mkdtempSync(join(tmpdir(), "breaded-spice-"));
  try {
    execFileSync("ngspice", ["-n", "-b", resolve(`test/reference/ac-${name}.cir`)], { cwd, timeout: 30000 });
    return readFileSync(join(cwd, "ac.dat"), "utf8").trim().split(/\r?\n/)
      .map(line => line.trim().split(/\s+/).map(Number));
  } finally {
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
}

// Both transfer functions have the form 1 / (1 + jx).
for (const [name, circuit, output, x] of [
  ["rc", rc, "C1", w => w * 1000 * 100e-9],
  ["rlc", rlc, "R1", w => (w * 0.01 - 1 / (w * 1e-6)) / 20],
]) {
  test(`${name} sweep matches the analytical transfer function on a logarithmic grid`, () => {
    const sweep = frequencyResponse(circuit, output, 10, 100000, 81);
    assert.equal(sweep.input, "V1");
    assert.equal(sweep.output, output);
    assert.equal(sweep.points.length, 81);
    for (const [i, point] of sweep.points.entries()) {
      const hz = 10 * 10 ** (i / 20);
      near(point.hz, hz, hz * 1e-12, "frequency");
      const ratio = x(2 * Math.PI * hz);
      check(point, 1 / Math.hypot(1, ratio), -Math.atan(ratio) * 180 / Math.PI);
    }
  });

  if (process.env.BREADED_NGSPICE === "1") test(`${name} AC magnitude and phase agree with ngspice`, () => {
    const reference = ngspice(name);
    const { points } = frequencyResponse(circuit, output, 10, 100000, 81);
    assert.equal(reference.length, points.length);
    for (const [i, row] of reference.entries()) {
      // wrdata writes one frequency followed by a real/imaginary pair per node.
      assert.equal(row.length, 5);
      const [hz, vr, vi, real, imag] = row;
      const amplitude = Math.hypot(vr, vi);
      const phase = Math.atan2(imag, real) - Math.atan2(vi, vr);
      near(points[i].hz, hz, hz * 1e-10, "ngspice frequency");
      check(points[i], Math.hypot(real, imag) / amplitude, phase * 180 / Math.PI, amplitude, 1e-6);
    }
  });
}

test("series resonance cancels equal, opposite L and C drops at five times the input voltage", () => {
  const hz = 1 / (2 * Math.PI * Math.sqrt(0.01 * 1e-6));
  check(at(rlc, "R1", hz), 1, 0);
  check(at(rlc, "L1", hz), 5, 90);
  check(at(rlc, "C1", hz), 5, -90);
  const lossless = network(input, [inductor(0.01), "in", "mid"], [capacitor(1e-6), "mid", "gnd"]);
  assert.throws(() => at(lossless, "L1", hz), /singular|resonance/i);
});

test("a very small nonzero voltage drop still has gain and phase", () => {
  const highPass = network(input, [capacitor(1e-12), "in", "out"], [resistor("R1", 1), "out", "gnd"]);
  const ratio = 2 * Math.PI * 0.1 * 1e-12;
  const gain = ratio / Math.hypot(1, ratio);
  const point = at(highPass, "R1", 0.1);
  check(point, gain, Math.atan(1 / ratio) * 180 / Math.PI);
  near(point.gain, gain, gain * 1e-8, "small signal gain");
  near(point.volts, 2 * gain, gain * 1e-8, "small signal peak voltage");
});

test("a bridge measures the difference between two loaded divider taps, with polarity", () => {
  const bridge = (a, b) => network(
    [resistor("R5", 1250), a, b], [resistor("R1", 1000), "in", "left"],
    [resistor("R2", 1000), "left", "gnd"], input, [resistor("R3", 1000), "in", "right"],
    [resistor("R4", 3000), "right", "gnd"]);
  // Open-circuit tap difference 3/4 − 1/2, halved by the 1.25 kΩ load.
  check(at(bridge("right", "left"), "R5"), 0.125, 0);
  const reversed = at(bridge("left", "right"), "R5");
  check({ ...reversed, phase: Math.abs(reversed.phase) }, 0.125, 180);
});

test("switch bypass, resistor deviation, zero output and one-volt AC defaults", () => {
  const divider = (drive, closed) => network([drive, "in", "gnd"],
    [{ ...resistor("R1", 1000), deviation: 0.25 }, "in", "out"], [resistor("R2", 1250), "out", "gnd"],
    [{ kind: "switch", id: "S1", closed }, "out", "gnd"]);
  const dc = { kind: "source", id: "V1", volts: 5 };
  check(at(divider(dc, false), "R2"), 0.5, 0, 1);
  check(at(divider({ ...dc, pulse: { low: 0, period: 0.01, duty: 0.5 } }, false), "R2"), 0.5, 0, 1);
  check(at(divider({ ...dc, generator: { wave: "triangle", amplitude: 3, hz: 12 } }, false), "R2"), 0.5, 0, 3);
  assert.deepEqual(at(divider(source, true), "R2"), { hz: 1000, gain: 0, volts: 0, db: null, phase: null });
});

test("sweep limits, single-frequency readings and malformed requests", () => {
  const { points } = frequencyResponse(rc, "C1", 0.1, 1e6, 401);
  assert.equal(points.length, 401);
  assert.equal(points[0].hz, 0.1);
  assert.equal(points.at(-1).hz, 1e6);
  assert.deepEqual(frequencyResponse(rc, "C1", 0.1, 1e6, 2).points, [points[0], points.at(-1)]);
  assert.deepEqual(frequencyResponse(rc, "C1", 0.1, 0.1, 1).points, [points[0]]);
  for (const args of [[0.09, 1, 2], [1, 1e6 + 1, 2], [20, 10, 2], [10, 10, 2], [1, 10, 1],
    [1, 10, 0], [1, 10, 402], [1, 10, 2.5], [NaN, 10, 2], [1, Infinity, 2], [1, 10, NaN]]) {
    assert.throws(() => frequencyResponse(rc, "C1", ...args), String(args));
  }
  assert.throws(() => at(rc, "missing"));
});

test("component ranges and network size are bounded", () => {
  for (const [make, min, max] of [[inductor, 1e-9, 100], [capacitor, 1e-12, 1], [r => resistor("R1", r), 1, 1e9]]) {
    const measure = part => at(network(input, [part, "in", "gnd"]), part.id);
    for (const value of [min, max]) check(measure(make(value)), 1, 0);
    for (const value of [min / 2, max * 2, NaN]) assert.throws(() => measure(make(value)));
  }
  const parallel = n => network(input, ...Array.from({ length: n }, (_, i) => [resistor("R" + i, 1000), "in", "gnd"]));
  check(at(parallel(31), "R1"), 1, 0);
  assert.throws(() => at(parallel(32), "R1"));
});

test("reject missing or extra drives, unsupported parts, dangling terminals, floating islands and shorts", () => {
  const load = [resistor("R1", 1000), "in", "gnd"];
  const disconnected = network(input, load);
  delete disconnected.connections["R1.b"];
  for (const circuit of [
    network(load), network(input, load, [{ ...source, id: "V2" }, "in", "gnd"]),
    network(input, load, [{ kind: "led", id: "D1", drop: 2 }, "in", "gnd"]),
    disconnected, network(input, load, [capacitor(1e-6), "x", "y"]),
    network(input, load, [{ kind: "switch", id: "S1", closed: true }, "in", "gnd"]),
  ]) assert.throws(() => at(circuit, "R1"));
});
