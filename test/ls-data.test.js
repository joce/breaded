import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "../dist/circuit.js";
import { logicTrace } from "../dist/digital.js";
import { simulateLogic } from "../dist/logic.js";
import { dataGates } from "../dist/ls-data.js";

// DIP pin numbers in increasing bit weight, taken from the chip pinouts
// independently of the simulator's package definitions.
const data = [14, 13, 12, 11], q = [3, 4, 5, 6]; // TI SDLS067A
const a = [2, 3, 4, 5, 6, 7, 8, 9], b = [18, 17, 16, 15, 14, 13, 12, 11]; // TI SDLS146B
const left = [5, 3, 14, 12], right = [6, 2, 15, 11], sum = [4, 1, 13, 10, 9]; // 74LS283, C4 last

const input = (time, number, value) => ({ time, pin: "source." + number, net: "U." + number, value: String(value) });
const word = (time, pins, n) => pins.map((pin, i) => input(time, pin, typeof n === "number" ? (n >> i) & 1 : n));
const run = (chip, drives, until) => simulateLogic(dataGates("U", chip, pin => pin), drives, until);
const bits = (trace, time, pins) => {
  const { drivers } = trace.frames.findLast(f => f.time <= time);
  return pins.toReversed().map(pin => drivers["U." + pin]).join("");
};

test("74LS173A captures on a rising edge with G1 and G2 low and holds if either goes high", () => {
  const trace = run("74LS173A", [
    ...word(0, [1, 2, 9, 10, 15], 0), input(0, 7, 1), ...word(0, data, 9),
    input(25, 7, 0), input(50, 7, 1), ...word(55, data, 6),
    input(75, 7, 0), input(80, 9, 1), input(100, 7, 1),
    input(125, 7, 0), input(130, 9, 0), input(130, 10, 1), input(150, 7, 1),
    input(175, 7, 0), input(180, 10, 0), input(200, 7, 1),
    input(225, 15, 1), input(250, 15, 0),
  ], 280);
  assert.deepEqual(trace.warnings, []);
  for (const [time, expected] of [
    [24, "0000"], [67, "0000"], [68, "1001"], [118, "1001"], [168, "1001"],
    [217, "1001"], [218, "0110"], [242, "0110"], [243, "0000"], [280, "0000"],
  ]) assert.equal(bits(trace, time, q), expected, time + " ns");
});

test("either output control on a 74LS173A can release the bus while loading a new value", () => {
  for (const control of [1, 2]) {
    const trace = run("74LS173A", [
      ...word(0, [1, 2, 7, 9, 10, 15], 0), ...word(0, data, 13),
      input(25, control, 1), input(50, 7, 1), input(75, control, 0),
    ], 93);
    assert.equal(bits(trace, 42, q), "0000");
    assert.equal(bits(trace, 43, q), "ZZZZ");
    assert.equal(bits(trace, 92, q), "ZZZZ");
    assert.equal(bits(trace, 93, q), "1101");
  }
});

test("two clocked 74LS173A packages sample the old upstream word at the same instant", () => {
  const parts = [
    { kind: "source", id: "V", volts: 5 },
    { kind: "source", id: "P", volts: 5, pulse: { low: 0, period: 100e-9, duty: 0.5 } },
  ];
  const connections = { "V.a": "vcc", "V.b": "ref", "P.a": "clock", "P.b": "ref" };
  for (const id of ["U1", "U2"]) {
    parts.push({ kind: "ic", id, chip: "74LS173A" });
    for (const pin of [1, 2, 8, 9, 10, 15]) connections[id + "." + pin] = "ref";
    connections[id + ".7"] = "clock";
    connections[id + ".16"] = "vcc";
  }
  for (const [i, pin] of data.entries()) {
    connections["U1." + pin] = i === 0 || i === 3 ? "vcc" : "ref";
    connections["U1." + q[i]] = connections["U2." + pin] = "wire" + i;
  }
  const { frames, diagnostics } = logicTrace({ parts, connections, selection: null }, 218);
  assert.deepEqual(diagnostics, []);
  const wordAt = (time, id) => {
    const { pins } = frames.findLast(f => f.time <= time);
    return q.reduce((v, pin, i) => v + Number(pins[id + "." + pin]) * 2 ** i, 0);
  };
  assert.deepEqual([18, 117, 118, 217, 218].map(t => [wordAt(t, "U1"), wordAt(t, "U2")]),
    [[0, 0], [0, 0], [9, 0], [9, 0], [9, 9]]);
});

test("enabling a 74LS173A with an uncertain clock loses its contents until the next known load", () => {
  for (const level of ["X", "Z"]) {
    const trace = run("74LS173A", [
      ...word(0, [1, 2, 7, 10, 15], 0), input(0, 9, 1), ...word(0, data, 15),
      input(25, 7, level), input(50, 9, 0), input(75, 7, 0), input(100, 7, 1),
    ], 118);
    assert.equal(bits(trace, 49, q), "0000");
    assert.equal(bits(trace, 68, q), "XXXX");
    assert.equal(bits(trace, 117, q), "XXXX");
    assert.equal(bits(trace, 118, q), "1111");
  }
});

test("74LS245 releases both ports during turnaround and maps all eight channels in either direction", () => {
  const trace = run("74LS245", [
    input(0, 1, 1), input(0, 19, 0), ...word(0, a, 0x93),
    ...word(24, a, 0x6c), input(40, 19, 1), ...word(56, a, "Z"),
    ...word(56, b, 0xad), input(56, 1, 0), input(72, 19, 0), input(88, 19, 1),
  ], 96);
  assert.deepEqual(trace.warnings, []);
  const off = "ZZZZZZZZ";
  for (const [time, portA, portB] of [
    [31, off, "10010011"], [32, off, "01101100"], [47, off, "01101100"],
    [48, off, off], [79, off, off], [80, "10101101", off], [96, off, off],
  ]) assert.deepEqual([bits(trace, time, a), bits(trace, time, b)], [portA, portB], time + " ns");
});

test("74LS283 adds both operands and carry-in for all 512 input words", () => {
  const drives = [];
  for (let value = 0; value < 512; value++) {
    drives.push(...word(value * 20, [...left, ...right, 7], value));
  }
  const trace = run("74LS283", drives, 512 * 20);
  assert.deepEqual(trace.warnings, []);
  for (let value = 0; value < 512; value++) {
    const x = value & 15, y = (value >> 4) & 15, cin = value >> 8;
    const expected = (x + y + cin).toString(2).padStart(5, "0");
    assert.equal(bits(trace, value * 20 + 16, sum), expected, x + " + " + y + " + " + cin);
  }
});

test("74LS283 waits 16 ns for an overflow and keeps the low sum bits when a high input floats", () => {
  const trace = run("74LS283", [
    ...word(0, left, 15), ...word(0, right, 0), input(0, 7, 0),
    input(24, 7, 1), input(48, 12, "Z"),
  ], 64);
  assert.equal(bits(trace, 39, sum), "01111");
  assert.equal(bits(trace, 40, sum), "10000");
  assert.equal(bits(trace, 64, sum), "XX000");
});

function shared(enable1, enable2, line = "bus") {
  const connections = { "V.a": "plus", "V.b": "ref" };
  const parts = [{ id: "V", kind: "source", volts: 5 }];
  for (const [id, enable, level] of [["U1", enable1, "plus"], ["U2", enable2, "ref"]]) {
    parts.push({ kind: "ic", id, chip: "74LS245" });
    connections[id + ".1"] = "plus";
    connections[id + ".19"] = enable ? "ref" : "plus";
    connections[id + ".10"] = "ref";
    connections[id + ".20"] = "plus";
    for (const pin of a) connections[id + "." + pin] = level;
    connections[id + ".18"] = line;
  }
  return { parts, connections, selection: null };
}

test("a disabled 74LS245 contributes no drive or meter load on an active bus or rail", () => {
  for (const [first, second, net, level] of [
    [true, false, "bus", "1"], [false, true, "bus", "0"],
    [false, false, "plus", "1"], [false, false, "ref", "0"],
  ]) {
    const circuit = shared(first, second, net);
    const report = inspect(circuit);
    assert.deepEqual(report.diagnostics, []);
    const volts = report.measurements.volts[net];
    if (net === "bus") assert.ok(level === "1" ? volts >= 2 : volts <= 0.8);
    else assert.equal(volts, level === "1" ? 5 : 0);
    for (const frame of [report.logic, logicTrace(circuit, 50).frames.at(-1)]) {
      assert.equal(frame.pins["U1.18"], level);
      assert.equal(frame.pins["U2.18"], level);
      assert.equal(frame.drives["U1.18"], first ? "1" : "Z");
      assert.equal(frame.drives["U2.18"], second ? "0" : "Z");
    }
  }
});

test("two released 74LS245 outputs leave a weak pull-up in control", () => {
  const circuit = shared(false, false);
  assert.equal(inspect(circuit).logic.pins["U1.18"], "Z");
  circuit.parts.push({ kind: "resistor", id: "R", ohms: 10000 });
  Object.assign(circuit.connections, { "R.a": "plus", "R.b": "bus" });
  const report = inspect(circuit);
  assert.deepEqual(report.diagnostics, []);
  assert.equal(report.logic.pins["U1.18"], "1");
  assert.equal(report.logic.drives["U1.18"], "Z");
  assert.equal(report.measurements.volts.bus, 5);
});

test("opposed 74LS245 outputs report the conflicting drivers on the shared net", () => {
  const circuit = shared(true, true);
  const { diagnostics, frames } = logicTrace(circuit, 50);
  const conflict = diagnostics.find(d => d.code === "Contention" && d.net === "bus");
  assert.match(conflict.message, /U1\.18/);
  assert.match(conflict.message, /U2\.18/);
  const { pins, drives } = frames.at(-1);
  assert.equal(pins["U1.18"], "X");
  assert.equal(pins["U2.18"], "X");
  assert.equal(drives["U1.18"], "1");
  assert.equal(drives["U2.18"], "0");
  assert.equal(inspect(circuit).measurements, null);
});
