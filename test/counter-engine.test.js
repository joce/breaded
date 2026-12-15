import assert from "node:assert/strict";
import test from "node:test";
import { counterGates } from "../dist/counter.js";
import { nand, simulateLogic } from "../dist/logic.js";

const drive = (time, net, value) => ({ time, pin: net, net, value });
const counter = (id = "U1", modulus) => counterGates(id, pin => pin, modulus);
const setup = [drive(0, "U1.1", "0"), drive(0, "U1.2", "0"), drive(0, "U1.3", "1")];
function at(trace, time, id = "U1") {
  const { drivers } = trace.frames.findLast(f => f.time <= time);
  // CARRY, Q3, Q2, Q1, Q0
  return [4, 6, 7, 8, 9].map(n => drivers[id + "." + n]).join("");
}

test("outputs sharing a cell sample a simultaneous event once, independent of pin order", () => {
  let calls = 0;
  const cell = { sample(previous, values) {
    ++calls;
    return previous ? values : ["0", "0"];
  } };
  const gates = ["a", "b"].map((pin, i) => ({
    pin, net: pin, inputs: ["d1", "d2"], cell, evaluate: state => state[i], rise: 5, fall: 5,
  }));
  const drives = [drive(0, "d1", "0"), drive(0, "d2", "0"), drive(10, "d1", "1"), drive(10, "d2", "1")];
  const trace = simulateLogic(gates, drives, 20);
  assert.equal(calls, 4); // t = 0, 5, 10, 15
  assert.deepEqual(trace.frames.at(-1).drivers, { a: "1", b: "1", d1: "1", d2: "1" });
  assert.deepEqual(simulateLogic(gates.toReversed(), drives.toReversed(), 20), trace);
  assert.throws(() => simulateLogic([gates[0], { ...gates[1], inputs: ["d1"] }], drives, 20), /same inputs/);
});

test("startup high is not an edge, simultaneous controls take priority and reset works between edges", () => {
  const gates = counter();
  const drives = [
    ...setup.slice(1), drive(0, "U1.1", "1"),
    drive(20, "U1.1", "0"), drive(30, "U1.1", "1"), drive(30, "U1.3", "0"),
    drive(50, "U1.1", "0"), drive(60, "U1.1", "1"), drive(60, "U1.3", "1"),
    drive(82, "U1.2", "1"), drive(100, "U1.2", "0"),
    drive(110, "U1.1", "0"), drive(120, "U1.1", "1"), drive(120, "U1.2", "1"),
  ];
  const trace = simulateLogic(gates, drives, 140);
  assert.deepEqual(trace.warnings, []);
  assert.equal(at(trace, 9), "XXXXX");
  assert.equal(at(trace, 10), "00000");
  assert.equal(at(trace, 69), "00000");
  assert.equal(at(trace, 70), "00001");
  assert.equal(at(trace, 91), "00001");
  assert.equal(at(trace, 92), "00000");
  assert.equal(at(trace, 140), "00000");
  assert.deepEqual(simulateLogic(gates.toReversed(), drives.toReversed(), 140), trace);
});

test("a rollover advances the next package once and the same gate objects replay from zero", () => {
  const gates = [...counter(), ...counterGates("U2", pin => ({
    "U2.1": "U1.4", "U2.2": "U1.2", "U2.3": "U1.3",
  })[pin] ?? pin, 6)];
  const drives = [...setup];
  for (let i = 1; i <= 61; ++i) {
    drives.push(drive(40 * i, "U1.1", "1"), drive(40 * i + 20, "U1.1", "0"));
  }
  const trace = simulateLogic(gates, drives, 2500);
  assert.deepEqual(trace.warnings, []);
  assert.equal(at(trace, 409), "01001");
  assert.equal(at(trace, 410), "10000");
  assert.equal(at(trace, 419, "U2"), "00000");
  assert.equal(at(trace, 420, "U2"), "00001");
  assert.equal(at(trace, 449), "10000");
  assert.equal(at(trace, 450), "00001");
  assert.equal(at(trace, 2420, "U2"), "10000");
  assert.equal(at(trace, 2460), "00001");
  assert.equal(at(trace, 2460, "U2"), "10000");
  const partial = simulateLogic(gates, drives, 459);
  assert.deepEqual(partial.frames, trace.frames.filter(frame => frame.time <= 459));
});

test("unknown controls cannot invent a valid count and a known reset restores it", () => {
  const trace = simulateLogic(counter(), [
    ...setup, drive(20, "U1.3", "Z"), drive(40, "U1.1", "1"),
    drive(60, "U1.3", "1"), drive(80, "U1.2", "1"), drive(100, "U1.2", "0"),
    drive(120, "U1.1", "0"), drive(140, "U1.1", "X"), drive(160, "U1.2", "1"),
    drive(180, "U1.2", "Z"),
  ], 200);
  assert.equal(at(trace, 35), "00000");
  assert.equal(at(trace, 70), "XXXXX");
  assert.equal(at(trace, 110), "00000");
  assert.equal(at(trace, 150), "XXXXX");
  assert.equal(at(trace, 170), "00000");
  assert.equal(at(trace, 190), "XXXXX");
});

test("disabling the counter holds the value but still ends the carry pulse", () => {
  const trace = simulateLogic(counter("U1", 2), [
    ...setup, drive(20, "U1.1", "1"), drive(40, "U1.1", "0"),
    drive(60, "U1.1", "1"), drive(80, "U1.1", "0"),
    drive(90, "U1.3", "0"), drive(100, "U1.1", "1"),
  ], 120);
  assert.equal(at(trace, 109), "10000");
  assert.equal(at(trace, 110), "00000");
  for (const invalid of [1, 2.5, 17, NaN]) assert.throws(() => counter("U1", invalid), /modulus/);
});

test("an unstable combinational oscillator repeats its own waveform before the combined state repeats", () => {
  const oscillator = { pin: "inv", net: "U1.1", inputs: ["U1.1", "start"], evaluate: nand, rise: 10, fall: 10 };
  const trace = simulateLogic([oscillator, ...counter()], [
    ...setup.slice(1), drive(0, "start", "0"), drive(50, "start", "1"),
  ], 500);
  assert.equal(trace.warnings.length, 1);
  assert.equal(trace.warnings[0].code, "Unstable");
  assert.equal(trace.warnings[0].net, "U1.1");
  assert.match(trace.warnings[0].message, /200 ns/);
});
