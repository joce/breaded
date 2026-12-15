import assert from "node:assert/strict";
import test from "node:test";
import { nand, simulateLogic } from "../dist/logic.js";

const gate = (pin, net, ...inputs) => ({ pin, net, inputs, evaluate: nand, rise: 9, fall: 10 });
const drive = (time, net, value, pin = net) => ({ time, pin, net, value });

function transitions(frames, net) {
  return frames.filter((frame, i) => !i || frame.levels[net] !== frames[i - 1].levels[net])
    .map(({ time, levels }) => [time, levels[net]]);
}

test("a low input determines a NAND output even when the other input is unknown or open", () => {
  const levels = ["0", "1", "X", "Z"];
  assert.deepEqual(levels.map(a => levels.map(b => nand([a, b]))), [
    ["1", "1", "1", "1"],
    ["1", "0", "X", "X"],
    ["1", "X", "X", "X"],
    ["1", "X", "X", "X"],
  ]);
});

test("a pull-up takes over when the last strong driver releases the net", () => {
  const { frames, warnings } = simulateLogic([], [
    { ...drive(0, "bus", "1", "R1.a"), weak: true },
    drive(0, "bus", "0", "U1.3"), drive(5, "bus", "Z", "U1.3"),
    drive(10, "bus", "X", "U1.3"), drive(15, "bus", "Z", "U1.3"),
    drive(0, "unused", "Z"),
  ], 15);
  assert.deepEqual(warnings, []);
  assert.deepEqual(transitions(frames, "bus"), [[0, "0"], [5, "1"], [10, "X"], [15, "1"]]);
  assert.deepEqual(transitions(frames, "unused"), [[0, "Z"]]);
});

test("opposed drivers remain individually readable through contention and recover on release", () => {
  const { frames, warnings } = simulateLogic([], [
    drive(0, "bus", "1", "U1.3"), drive(0, "bus", "1", "U2.3"),
    drive(5, "bus", "0", "U2.3"), drive(10, "bus", "Z", "U1.3"),
  ], 10);
  assert.deepEqual(transitions(frames, "bus"), [[0, "1"], [5, "X"], [10, "0"]]);
  assert.equal(frames[1].drivers["U1.3"], "1");
  assert.equal(frames[1].drivers["U2.3"], "0");
  assert.deepEqual(warnings.map(w => [w.code, w.net, w.time]), [["Contention", "bus", 5]]);
});

test("simultaneous changes resolve together regardless of gate and source order", () => {
  const gates = [gate("U1.3", "bus", "a", "a"), gate("U2.3", "bus", "b", "b")];
  const drives = [drive(0, "a", "0"), drive(0, "b", "0"), drive(20, "a", "1"), drive(20, "b", "1")];
  const trace = simulateLogic(gates, drives, 30);
  assert.deepEqual(trace.warnings, []);
  assert.deepEqual(trace.frames.map(f => [f.time, f.levels.bus]), [[0, "X"], [9, "1"], [20, "1"], [30, "0"]]);
  assert.deepEqual(simulateLogic(gates.toReversed(), drives.toReversed(), 30), trace);
  assert.deepEqual(simulateLogic(gates, drives, 29).frames, trace.frames.slice(0, -1));
});

test("inertial delay rejects short pulses and passes a pulse exactly as long as the delay", () => {
  const gates = [gate("U1.3", "y", "a", "b")];
  const drives = [
    drive(0, "a", "0"), drive(0, "b", "0"), drive(5, "b", "1"), // Still requesting high since t = 0.
    drive(20, "a", "1"), drive(29, "a", "0"), // Cancel the pending fall at 30.
    drive(30, "a", "1"), drive(40, "a", "0"), // Exactly 10 ns high.
    drive(44, "a", "1"), drive(48, "a", "0"), // Cancel the rise at 49, start a new one.
  ];
  const { frames } = simulateLogic(gates, drives, 57);
  assert.deepEqual(transitions(frames, "y"), [[0, "X"], [9, "1"], [40, "0"], [57, "1"]]);
});

test("cross-coupled NANDs set, hold, reset and hold without an instability warning", () => {
  const gates = [gate("U1.3", "q", "set_n", "qb"), gate("U1.6", "qb", "reset_n", "q")];
  const { frames, warnings } = simulateLogic(gates, [
    drive(0, "set_n", "0"), drive(0, "reset_n", "1"), drive(30, "set_n", "1"),
    drive(60, "reset_n", "0"), drive(90, "reset_n", "1"),
  ], 200);
  assert.deepEqual(warnings, []);
  assert.deepEqual(transitions(frames, "q"), [[0, "X"], [9, "1"], [79, "0"]]);
  assert.deepEqual(transitions(frames, "qb"), [[0, "X"], [19, "0"], [69, "1"]]);
});

test("a NAND feeding itself is stable with a low enable and unstable when enabled", () => {
  const gates = [gate("U1.3", "q", "q", "enable")];
  const disabled = drive(0, "enable", "0");
  const trace = simulateLogic(gates, [disabled], 100);
  assert.deepEqual(trace.warnings, []);
  assert.equal(trace.frames.at(-1).levels.q, "1");
  for (const drives of [[drive(0, "enable", "1")], [disabled, drive(30, "enable", "1")]]) {
    const { warnings } = simulateLogic(gates, drives, 1000);
    assert.ok(warnings.some(w => w.code === "Unstable" && w.net === "q"));
  }
});

test("ambiguous simultaneous writes and invalid nanosecond times are rejected", () => {
  assert.throws(() => simulateLogic([], [drive(0, "a", "1"), drive(0, "a", "0")], 20));
  for (const invalid of [-1, 0.5, NaN, Infinity]) {
    assert.throws(() => simulateLogic([], [], invalid));
    assert.throws(() => simulateLogic([], [drive(invalid, "a", "0")], 20));
  }
  assert.throws(() => simulateLogic([{ ...gate("U1.3", "q", "q", "q"), fall: 0 }], [], 20));
});
