import assert from "node:assert/strict";
import test from "node:test";
import { advice } from "../dist/advice.js";
import { inspect } from "../dist/circuit.js";
import { solve } from "../dist/dc.js";

const supply = { kind: "source", id: "V1", a: "p", b: "0", volts: 5 };
const resistor = (id, a, b, ohms) => ({ kind: "resistor", id, a, b, ohms });
const led = (id, a, b, drop) => ({ kind: "led", id, a, b, drop });
const first = [resistor("R1", "p", "red", 300), led("D1", "red", "0", 2)];
const second = [led("D2", "p", "blue", 3), resistor("R2", "0", "blue", 400)];

function circuit(branches) {
  const connections = {};
  const parts = branches.map(({ a, b, base, ...part }) => {
    connections[part.id + ".a"] = a;
    connections[part.id + ".b"] = b;
    if (base) connections[part.id + ".base"] = base;
    return part;
  });
  return { parts, connections, selection: null };
}

function near(actual, expected) {
  for (const [key, value] of Object.entries(expected)) {
    assert.ok(Number.isFinite(actual[key]) && Math.abs(actual[key] - value) < 1e-10,
      `${key} expected ${value}, got ${actual[key]}`);
  }
}

function measured(project) {
  const report = inspect(project);
  assert.ok(report.measurements, JSON.stringify(report.diagnostics));
  return report;
}

test("parallel branches have individual voltage drops, signed currents and a common supply", () => {
  const parts = [supply, ...first, ...second];
  for (const order of [parts, parts.toReversed()]) {
    const { amps, volts, warnings } = solve(order);
    near(volts, { p: 5, red: 2, blue: 2, "0": 0 });
    near(amps, { V1: -0.015, R1: 0.01, D1: 0.01, D2: 0.005, R2: -0.005 });
    assert.deepEqual(warnings, []);
  }
});

test("a series string conducts above the sum of the drops and floats below it", () => {
  const string = [resistor("R1", "p", "a", 200), led("D1", "a", "mid", 1.8), led("D2", "mid", "0", 2.2)];
  const on = solve([supply, ...string]);
  near(on.volts, { a: 4, mid: 2.2 });
  near(on.amps, { V1: -0.005, R1: 0.005, D1: 0.005, D2: 0.005 });
  assert.deepEqual(on.warnings, []);

  for (const volts of [3, 4]) {
    const off = solve([{ ...supply, volts }, ...string]);
    near(off.volts, { a: volts });
    near(off.amps, { V1: 0, D1: 0, D2: 0, R1: 0 });
    if (volts < 4) assert.ok(!Object.hasOwn(off.volts, "mid"));
  }
});

test("loading a common feed can leave an initially forward-biased branch dark", () => {
  // With both LEDs open each anode reads 5 V. The red branch alone draws 10 mA,
  // pulling the shared node down to 3 V, below the other LED's 3.2 V drop.
  const parts = [supply, resistor("Feed", "p", "x", 200),
    resistor("R1", "x", "red", 100), led("D1", "red", "0", 2),
    resistor("R2", "x", "blue", 100), led("D2", "blue", "0", 3.2)];
  for (const order of [parts, parts.toReversed()]) {
    const { volts, amps } = solve(order);
    near(volts, { x: 3, red: 2, blue: 3 });
    near(amps, { V1: -0.01, Feed: 0.01, R1: 0.01, D1: 0.01, R2: 0, D2: 0 });
  }
});

test("closing a lower-drop path turns off the other LED on a shared resistor in either order", () => {
  for (const closed of [false, true]) {
    const parts = [supply, resistor("R1", "p", "x", 300), led("D1", "x", "0", 3),
      led("D2", "x", "s", 2), { kind: "switch", id: "S1", a: "s", b: "0", closed }];
    const current = (5 - (closed ? 2 : 3)) / 300;
    for (const order of [parts, parts.toReversed()]) {
      const { amps, volts } = solve(order);
      near(volts, { x: closed ? 2 : 3 });
      near(amps, { V1: -current, R1: current, D1: closed ? 0 : current,
        D2: closed ? current : 0, S1: closed ? current : 0 });
    }
  }
});

test("a disconnected loop stays floating without disturbing the powered branch", () => {
  const project = circuit([supply, ...first, led("D2", "x", "y", 2), resistor("R2", "y", "x", 300)]);
  const { measurements, diagnostics } = measured(project);
  near(measurements.amps, { V1: -0.01, D1: 0.01, D2: 0, R2: 0 });
  assert.deepEqual(diagnostics.filter(d => d.code === "Floating").map(d => d.net).sort(), ["x", "y"]);
  for (const net of ["x", "y"]) assert.ok(!Object.hasOwn(measurements.volts, net));
});

function expectSolverError(parts) {
  assert.throws(() => solve(parts), Error);
  const report = inspect(circuit(parts));
  assert.equal(report.measurements, null);
  assert.ok(report.diagnostics.some(d => d.code === "SolverError" && d.message), JSON.stringify(report.diagnostics));
}

test("equal parallel drops are ambiguous only when current flows through the shared resistor", () => {
  const pair = [...first, led("D2", "red", "0", 2)];
  expectSolverError([supply, ...pair]);
  for (const volts of [1.5, 2]) {
    const off = solve([{ ...supply, volts }, ...pair]);
    near(off.volts, { red: volts });
    near(off.amps, { V1: 0, D1: 0, D2: 0 });
    assert.deepEqual(off.warnings, []);
  }
});

test("matching path drops can make the split ambiguous even with distinct terminal pairs", () => {
  expectSolverError([supply, resistor("R1", "p", "x", 300), led("D1", "x", "0", 3.8),
    led("D2", "x", "mid", 1.8), led("D3", "mid", "0", 2)]);
});

test("an ideal supply at the drop leaves the LED off, but overvoltage invalidates all readings", () => {
  const atDrop = solve([supply, ...first, led("D2", "p", "0", 5)]);
  near(atDrop.amps, { V1: -0.01, D1: 0.01, D2: 0 });
  expectSolverError([supply, ...first, led("D2", "p", "0", 3)]);
  expectSolverError([supply, led("D1", "p", "mid", 2), led("D2", "mid", "0", 2)]);
});

function checkFeedback(project, report) {
  const notes = advice(project, report);
  const second = notes.find(n => n.parts.includes("D2"));
  const third = notes.find(n => n.parts.includes("D3"));
  assert.ok(second && third && second !== third);
  assert.ok((second.title + second.message).includes("D2"));
  assert.ok((third.title + third.message).includes("D3"));
  assert.ok(!notes.some(n => n.parts.includes("D1")));
}

test("each LED above 20 mA gets its own warning and advice, with no current clipping", () => {
  const project = circuit([supply, resistor("R1", "p", "a", 150), led("D1", "a", "0", 2),
    resistor("R2", "p", "b", 100), led("D2", "b", "0", 2),
    resistor("R3", "p", "c", 50), led("D3", "c", "0", 3)]);
  const report = measured(project);
  near(report.measurements.amps, { V1: -0.09, D1: 0.02, D2: 0.03, D3: 0.04 });
  assert.deepEqual(report.diagnostics.filter(d => d.code === "Overcurrent").map(d => d.part).sort(), ["D2", "D3"]);
  assert.equal(report.measurements.warnings.length, 2);
  checkFeedback(project, report);
});

test("reversed and under-driven LEDs get separate feedback while another branch stays lit", () => {
  const project = circuit([supply, ...first, resistor("R2", "p", "x", 300), led("D2", "0", "x", 2),
    resistor("R3", "p", "y", 1000), resistor("R4", "y", "0", 1000), led("D3", "y", "0", 3)]);
  const report = measured(project);
  near(report.measurements.volts, { x: 5, y: 2.5 });
  near(report.measurements.amps, { V1: -0.0125, D1: 0.01, D2: 0, D3: 0 });
  checkFeedback(project, report);
});

test("nonlinear and logic circuits retain their single-indicator limit", () => {
  for (const device of [
    { kind: "diode", id: "J1", a: "0", b: "p", saturation: 1e-12, ideality: 1.5, limit: 0.1 },
    { kind: "npn", id: "Q1", a: "p", base: "0", b: "0", saturation: 1e-14, beta: 100, reverseBeta: 1, limit: 0.1 },
  ]) {
    const parts = [supply, ...first, ...second, device];
    assert.ok(inspect(circuit([supply, ...first, device])).measurements);
    assert.throws(() => solve(parts), Error);
    const report = inspect(circuit(parts));
    assert.equal(report.measurements, null);
    assert.ok(report.diagnostics.some(d => d.code === "Unsupported"));
  }
  const logic = branches => {
    const project = circuit(branches);
    project.parts.push({ kind: "ic", id: "U1", chip: "74LS00" });
    Object.assign(project.connections, { "U1.14": "p", "U1.7": "0" });
    return inspect(project);
  };
  assert.ok(logic([supply, ...first]).measurements);
  const report = logic([supply, ...first, ...second]);
  assert.equal(report.measurements, null);
  assert.ok(report.diagnostics.some(d => /LED/i.test(d.message)));
});
