import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "../dist/circuit.js";
import { counterGates } from "../dist/counter.js";
import { logicTrace } from "../dist/digital.js";
import { nand, simulateLogic } from "../dist/logic.js";
import { measure } from "../dist/measure.js";

function biasedInput(reverse = false) {
  return {
    selection: null,
    parts: [
      { kind: "ic", id: "U1", chip: "74LS00" },
      { kind: "source", id: "V1", volts: 5 },
      { kind: "source", id: "V2", volts: 5, pulse: { period: 1e-7, duty: 0.5, low: 0 } },
      { kind: "led", id: "D1", drop: 2 },
      { kind: "resistor", id: "R1", ohms: 1000 },
    ],
    connections: {
      "V1.a": "vcc", "V1.b": "gnd", "V2.a": "signal", "V2.b": "gnd",
      "D1.a": reverse ? "tap" : "signal", "D1.b": reverse ? "signal" : "tap",
      "R1.a": "tap", "R1.b": "gnd",
      "U1.1": "tap", "U1.2": "vcc", "U1.3": "output", "U1.7": "gnd", "U1.14": "vcc",
      "U1.4": "gnd", "U1.5": "gnd", "U1.9": "gnd", "U1.10": "gnd", "U1.12": "gnd", "U1.13": "gnd",
    },
  };
}

test("a forward-biased LED raises the NAND input to 3 V in both the meter and logic", () => {
  const c = biasedInput();
  const circuit = { ...c, parts: c.parts.filter(p => p.id !== "V2"), connections: {
    ...c.connections, "D1.a": "vcc",
  } };
  delete circuit.connections["V2.a"];
  delete circuit.connections["V2.b"];
  const report = inspect(circuit);
  assert.deepEqual(report.diagnostics, []);
  const { volts, amps } = measure(circuit, report, "U1.1", "U1.7", "D1");
  assert.equal(volts, 5 - 2);
  assert.ok(Math.abs(amps - 3 / 1000) < 1e-12);
  assert.equal(report.logic.pins["U1.1"], "1");
  assert.equal(report.logic.pins["U1.3"], "0");
});

test("an LED across stiff rails cannot suppress an unrelated pull-up", () => {
  const c = biasedInput();
  const circuit = { ...c, connections: {
    ...c.connections, "D1.a": "vcc", "D1.b": "gnd", "R1.b": "vcc",
  } };
  const report = inspect(circuit);
  assert.ok(report.diagnostics.some(d => d.code === "SolverError"));
  assert.equal(report.logic.pins["U1.1"], "1");
  assert.equal(logicTrace(circuit, 110).frames.at(-1).pins["U1.3"], "0");
});

test("LED conduction is recomputed at each input edge before the NAND propagation delay", () => {
  const { frames, diagnostics } = logicTrace(biasedInput(), 110);
  assert.deepEqual(diagnostics, []);
  const at = time => frames.findLast(f => f.time <= time).pins;
  const times = [10, 50, 58, 59, 100, 109, 110];
  assert.deepEqual(times.map(t => at(t)["U1.1"]), ["1", "0", "0", "0", "1", "1", "1"]);
  assert.deepEqual(times.map(t => at(t)["U1.3"]), ["0", "0", "0", "1", "1", "1", "0"]);
});

test("a reversed LED leaves the input pulled to ground through both pulse phases", () => {
  const circuit = biasedInput(true);
  const report = inspect(circuit);
  assert.deepEqual(report.diagnostics, []);
  const { volts, amps } = measure(circuit, report, "U1.1", "U1.7", "D1");
  assert.equal(volts, 0);
  assert.equal(amps, 0);
  const { frames } = logicTrace(circuit, 110);
  assert.ok(frames.every(f => f.pins["U1.1"] === "0"));
  assert.equal(frames.at(-1).pins["U1.3"], "1");
});

test("an output LED still sinks current without feeding back into the NAND inputs", () => {
  const c = biasedInput();
  const circuit = { ...c, connections: {
    ...c.connections, "U1.1": "signal", "D1.a": "vcc", "R1.b": "output",
  } };
  const report = inspect(circuit);
  assert.deepEqual(report.diagnostics, []);
  const { volts, amps } = measure(circuit, report, "U1.3", "U1.7", "D1");
  assert.equal(volts, 0.35);
  assert.ok(Math.abs(amps - (5 - 2 - 0.35) / 1000) < 1e-12);
  assert.equal(report.logic.pins["U1.3"], "0");
  assert.equal(logicTrace(circuit, 60).frames.at(-1).pins["U1.3"], "1");
});

const drive = (time, net, value) => ({ time, net, pin: net, value });
const counter = () => counterGates("C", pin => pin);
function countAt(trace, time) {
  const { drivers } = trace.frames.findLast(f => f.time <= time);
  return [6, 7, 8, 9].map(pin => drivers["C." + pin]).join("");
}

for (const level of ["X", "Z"]) {
  test(`enabling a BCD10 while CLK remains ${level} loses the count until reset`, () => {
    const trace = simulateLogic(counter(), [
      drive(0, "C.1", "0"), drive(0, "C.2", "0"), drive(0, "C.3", "0"),
      drive(20, "C.1", level), drive(40, "C.3", "1"), drive(60, "C.1", "1"),
      drive(80, "C.1", "0"), drive(100, "C.1", "1"), drive(120, "C.2", "1"),
      drive(140, "C.2", "0"), drive(160, "C.1", "0"), drive(180, "C.1", "1"),
    ], 190);
    assert.equal(countAt(trace, 39), "0000");
    assert.equal(countAt(trace, 50), "XXXX");
    assert.equal(countAt(trace, 70), "XXXX");
    assert.equal(countAt(trace, 110), "XXXX");
    assert.equal(countAt(trace, 130), "0000");
    assert.equal(countAt(trace, 190), "0001");
  });
}

test("delayed first clock level establishes a baseline even across other startup events", () => {
  const clock = { pin: "N", net: "C.1", inputs: ["input", "high"], evaluate: nand, rise: 25, fall: 25 };
  const trace = simulateLogic([...counter(), clock], [
    drive(0, "C.2", "0"), drive(0, "C.3", "1"), drive(0, "input", "0"), drive(0, "high", "1"),
    drive(40, "input", "1"), drive(80, "input", "0"),
  ], 115);
  assert.equal(countAt(trace, 35), "0000");
  assert.equal(countAt(trace, 114), "0000");
  assert.equal(countAt(trace, 115), "0001");
});
