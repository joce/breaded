import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { edit, emptyCircuit, inspect } from "../dist/circuit.js";
import { logicTrace } from "../dist/digital.js";
import { packagePins } from "../dist/packages.js";

const timer = { kind: "ic", id: "U1", chip: "NE555" };
const apply = (circuit, ...commands) => Effect.runSync(edit(circuit, commands));
const place = part => ({ _tag: "Place", part });
const wire = (pin, net) => ({ _tag: "Wire", pin, net });
const resistor = (id, ohms) => ({ kind: "resistor", id, ohms });
const capacitor = (id, farads, initial = 0) => ({ kind: "capacitor", id, farads, initial });

// TI SLFS022K, table 4-1 and figure 6-5. Feed OUT into a real NAND
// inverter so we can count distinct pulses after propagation delay.
function clock(reset = "vcc") {
  const nets = {
    "V1.a": "vcc", "V1.b": "ref", "RA.a": "vcc", "RA.b": "discharge",
    "RB.a": "timing", "RB.b": "discharge", "C1.a": "timing", "C1.b": "ref",
    "U1.1": "ref", "U1.2": "timing", "U1.3": "clock", "U1.4": reset,
    "U1.6": "timing", "U1.7": "discharge", "U1.8": "vcc",
    "U2.1": "clock", "U2.2": "vcc", "U2.7": "ref", "U2.14": "vcc",
    "U2.4": "ref", "U2.5": "ref", "U2.9": "ref", "U2.10": "ref", "U2.12": "ref", "U2.13": "ref",
  };
  return apply(emptyCircuit(), place(timer), place({ kind: "ic", id: "U2", chip: "74LS00" }),
    place({ kind: "source", id: "V1", volts: 5 }), place(resistor("RA", 10_000)),
    place(resistor("RB", 15_000)), place(capacitor("C1", 100e-9)),
    ...Object.entries(nets).map(([pin, net]) => wire(pin, net)));
}

function transitions({ frames }, pin = "U1.3") {
  return frames.filter((f, i) => !i || frames[i - 1].pins[pin] !== f.pins[pin])
    .map(f => [f.time, f.pins[pin]]);
}

test("555 pinout follows the eight-pin package and CONT may have a bypass capacitor", () => {
  assert.deepEqual(packagePins(timer).map(p => [p.number, p.name]), [
    [1, "GND"], [2, "TRIG"], [3, "OUT"], [4, "RESET"], [5, "CONT"], [6, "THRES"], [7, "DISCH"], [8, "VCC"],
  ]);
  const bypass = apply(clock(), place(capacitor("C2", 10e-9)), wire("U1.5", "control"),
    wire("C2.a", "control"), wire("C2.b", "ref"));
  const trace = logicTrace(bypass, 10_000_000);
  assert.deepEqual(trace.diagnostics, []);
  assert.deepEqual(transitions(trace), transitions(logicTrace(clock(), trace.until)));
});

test("first charge from zero is longer than a steady high and edge times do not accumulate rounding error", () => {
  // 2.5 ms × ln(3) to reach 2/3 VCC. Subsequent low and high phases
  // take 1.5 ms × ln(2) and 2.5 ms × ln(2). Round only the final time.
  const circuit = clock();
  const trace = logicTrace(circuit, 9_331_429);
  assert.deepEqual(trace.diagnostics, []);
  assert.deepEqual(transitions(trace), [
    [0, "1"], [2_746_531, "0"], [3_786_251, "1"], [5_519_119, "0"],
    [6_558_840, "1"], [8_291_708, "0"], [9_331_429, "1"],
  ]);
  assert.deepEqual(transitions(logicTrace(circuit, 2_746_530)), [[0, "1"]]);
  const precharged = apply(circuit, { _tag: "Configure", part: capacitor("C1", 100e-9, 5 / 3) });
  assert.deepEqual(transitions(logicTrace(precharged, 1_732_868)), [[0, "1"], [1_732_868, "0"]]);
  const full = apply(circuit, { _tag: "Configure", part: capacitor("C1", 100e-9, 5) });
  assert.deepEqual(transitions(logicTrace(full, 1_647_918)), [[0, "0"], [1_647_918, "1"]]);
});

test("editing RA, RB or C changes the measured period and duty as predicted by the RC network", () => {
  // TI SLFS022K §6.3.2, T = ln(2)(RA + 2RB)C, duty = (RA + RB)/(RA + 2RB).
  // Each measured interval has at most 1 ns of uncertainty from its two edges.
  for (const [change, period, duty] of [
    [resistor("RA", 20_000), 3_465_735.903, 0.7],
    [resistor("RB", 30_000), 4_852_030.264, 4 / 7],
    [capacitor("C1", 200e-9), 5_545_177.444, 0.625],
  ]) {
    const circuit = apply(clock(), { _tag: "Configure", part: change });
    const trace = logicTrace(circuit, 15_000_000);
    const [, , [rise], [fall], [nextRise]] = transitions(trace);
    const measured = nextRise - rise;
    assert.ok(Math.abs(measured - period) <= 1, change.id);
    assert.ok(Math.abs((fall - rise) / measured - duty) <= 2 / measured, change.id);
  }
});

test("holding RESET low prevents both oscillation and a manual pulse", () => {
  const circuit = clock("ref");
  for (const manual of [undefined, { target: "U1", presses: [1_000_000], bounce: true, debounce: false }]) {
    const trace = logicTrace(circuit, 20_000_000, manual);
    assert.deepEqual(trace.diagnostics, []);
    assert.deepEqual(transitions(trace), [[0, "0"]]);
    assert.deepEqual(transitions(trace, "U2.3"), [[0, "X"], [9, "1"]]);
  }
});

test("a debounced step reaches the downstream NAND exactly once even when both button edges bounce", () => {
  const circuit = clock();
  const run = (bounce, debounce, presses = [1_000_000]) =>
    logicTrace(circuit, 40_000_000, { target: "U1", presses, bounce, debounce });
  const clean = run(false, false);
  assert.deepEqual(transitions(clean), [[0, "0"], [1_000_000, "1"], [11_000_000, "0"]]);
  assert.deepEqual(transitions(run(false, true)), [[0, "0"], [4_000_000, "1"], [14_000_000, "0"]]);
  const raw = run(true, false);
  const noisy = transitions(raw, "U2.3").filter(([, value]) => value === "0");
  assert.ok(noisy.filter(([t]) => t < 4_000_000).length > 1);
  assert.ok(noisy.some(([t]) => t > 11_000_000));
  const filtered = run(true, true);
  assert.deepEqual(filtered.diagnostics, []);
  const edges = transitions(filtered);
  assert.equal(edges.length, 3);
  const [, [rise], [fall]] = edges;
  const bounces = transitions(raw);
  assert.equal(rise, bounces.findLast(([t]) => t < 11_000_000)[0] + 3_000_000);
  assert.equal(fall, bounces.at(-1)[0] + 3_000_000);
  assert.deepEqual(transitions(filtered, "U2.3"), [[0, "X"], [9, "1"], [rise + 10, "0"], [fall + 9, "1"]]);
  const twice = run(true, true, [1_000_000, 21_000_000]);
  assert.equal(transitions(twice, "U2.3").filter(([, value]) => value === "0").length, 2);
});

test("broken timer wiring produces diagnostics instead of a plausible clock", () => {
  for (const pin of ["U1.1", "U1.2", "U1.4", "U1.6", "U1.7", "U1.8", "RA.a", "RB.b", "C1.b"]) {
    const broken = apply(clock(), { _tag: "Disconnect", pin });
    assert.ok(inspect(broken).diagnostics.length > 0, pin);
  }
});
