import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { analyzeBench, removeItem } from "../dist/bench.js";
import { advanceClock } from "../dist/clock.js";
import { fromBoard } from "../dist/convert.js";
import { logicTrace } from "../dist/digital.js";
import { compileDrawing } from "../dist/drawing.js";
import { boardFile, draftText, readBoard } from "../dist/portable.js";

const bench = readBoard(JSON.parse(readFileSync("examples/clock-board.breaded.json", "utf8"))).data;
const { circuit, report } = analyzeBench(bench);
const second = 1_000_000_000;
const at = (trace, time) => trace.frames.findLast(f => f.time <= time);
const face = frame => ["HT", "HU", "MT", "MU", "ST", "SU"].map(id => frame.displays[id].digit).join("");
const rewire = (pin, target) => ({ ...circuit, connections: { ...circuit.connections, [pin]: circuit.connections[target] } });

test("the six wired digits and accelerated clock agree on every second through midnight and the next minute", () => {
  assert.deepEqual(report.diagnostics, []);
  assert.equal(face(report.logic), "235955");
  const trace = logicTrace(circuit, 66 * second + 40);
  assert.deepEqual(trace.diagnostics, []);
  for (let tick = 0; tick <= 66; tick++) {
    const expected = new Date(Date.UTC(2000, 0, 1, 23, 59, 55 + tick)).toISOString().slice(11, 19);
    const fast = advanceClock(circuit, tick);
    assert.deepEqual(fast.warnings, []);
    assert.equal(fast.time, expected);
    assert.equal(face(at(trace, tick * second + 40)), expected.replaceAll(":", ""), "tick " + tick);
  }

  // A 10 ns delay per counter followed by another 10 ns for each decoder.
  const edge = delta => at(trace, 5 * second + delta);
  for (const [pin, delay] of [["Minutes.1", 10], ["Hours.1", 20], ["Hours.4", 30]]) {
    assert.equal(edge(delay - 1).pins[pin], "0");
    assert.equal(edge(delay).pins[pin], "1");
  }
  assert.deepEqual([19, 20, 30, 40].map(delta => face(edge(delta))), ["235959", "235900", "230000", "000000"]);
  assert.equal(at(trace, 6 * second + 10).pins["Minutes.1"], "0");
  assert.equal(at(trace, 65 * second + 20).pins["Hours.1"], "0");
});

test("both paired counters emit two complete BCD nibbles and pulse carry for one input cycle", () => {
  const pins = [13, 12, 11, 10, 9, 8, 6, 5]; // T3–T0 then Q3–Q0
  for (const modulus of [24, 60]) {
    const isolated = {
      selection: null, parts: [
        { kind: "source", id: "V", volts: 5 },
        { kind: "source", id: "C", volts: 5, pulse: { period: 1, low: 0, duty: 0.5 } },
        { kind: "ic", id: "U", chip: "COUNT" + modulus },
      ],
      connections: {
        "V.a": "plus", "V.b": "gnd", "C.b": "gnd", "C.a": "clk",
        "U.1": "clk", "U.2": "gnd", "U.3": "plus", "U.7": "gnd", "U.14": "plus",
      },
    };
    const trace = logicTrace(isolated, (modulus + 1) * second + 10);
    assert.deepEqual(trace.diagnostics, []);
    for (let tick = 0; tick <= modulus + 1; tick++) {
      const expected = (tick % modulus).toString().padStart(2, "0");
      const bits = [...expected].map(digit => Number(digit).toString(2).padStart(4, "0")).join("");
      const frame = at(trace, tick * second + 10);
      assert.equal(pins.map(n => frame.pins["U." + n]).join(""), bits);
      assert.equal(frame.pins["U.4"], tick === modulus ? "1" : "0");
    }
  }
});

test("setting, saving and restoring persist the register values across a non-midnight hour carry", () => {
  const { counts, time } = advanceClock(circuit, 9, "08:59:50");
  assert.equal(time, "08:59:59");
  assert.deepEqual({ ...counts }, { Hours: 8, Minutes: 59, Seconds: 59 });
  const parts = bench.parts.map(item => Object.hasOwn(counts, item.part.id)
    ? { ...item, part: { ...item.part, preset: counts[item.part.id] } } : item);
  const saved = draftText(boardFile({ ...bench, parts }));
  const restored = readBoard(JSON.parse(saved)).data;
  for (const c of [analyzeBench(restored).circuit, compileDrawing(fromBoard(restored))]) {
    const trace = logicTrace(c, second + 40);
    assert.deepEqual(trace.diagnostics, []);
    assert.equal(face(at(trace, 40)), "085959");
    assert.equal(face(trace.frames.at(-1)), "090000");
    assert.equal(advanceClock(c, 1).time, "09:00:00");
    assert.equal(advanceClock(c, 0).time, "08:59:59");
  }
  assert.equal(advanceClock(circuit, 0).time, "23:59:55");
});

test("large jumps preserve seconds across many days even with renamed and reordered packages", () => {
  const ids = { Hours: "UHour", Minutes: "constructor", Seconds: "UTick" };
  const parts = bench.parts.toReversed().map(item => Object.hasOwn(ids, item.part.id)
    ? { ...item, part: { ...item.part, id: ids[item.part.id] } } : item);
  const renamed = analyzeBench({ ...bench, parts }).circuit;
  for (const ticks of [0, 1, 59, 60, 3600, 86400, 90061, 1_000_000_000]) {
    const date = new Date(Date.UTC(2000, 0, 1, 12, 34, 56 + ticks));
    const result = advanceClock(renamed, ticks, "12:34:56");
    assert.deepEqual(result.warnings, []);
    assert.equal(result.time, date.toISOString().slice(11, 19));
    assert.deepEqual({ ...result.counts }, {
      UHour: date.getUTCHours(), constructor: date.getUTCMinutes(), UTick: date.getUTCSeconds(),
    });
  }
});

test("opening one display segment changes the measured face without changing the upstream counters", () => {
  const connections = { ...circuit.connections };
  delete connections["HU.10"]; // The middle bar on the 3 in 23.
  const c = { ...circuit, connections };
  const frame = logicTrace(c, 40).frames.at(-1);
  assert.equal(advanceClock(c, 0).time, "23:59:55");
  assert.deepEqual(frame.displays.HU, { lit: "abcd", digit: null });
  for (const id of ["HT", "MT", "MU", "ST", "SU"]) {
    assert.deepEqual(frame.displays[id], report.logic.displays[id]);
  }
});

test("removing each carry jumper stops exactly the downstream digits and identifies the open clock input", () => {
  for (const [jumper, pin, expected] of [
    ["SecondCarry", "Minutes.1", "23:59:01"], ["MinuteCarry", "Hours.1", "23:00:01"],
  ]) {
    const broken = analyzeBench(removeItem(bench, jumper)).circuit;
    const result = advanceClock(broken, 6);
    assert.equal(result.time, expected);
    assert.ok(result.warnings.some(w => w.includes(pin)));
    const trace = logicTrace(broken, 6 * second + 40);
    assert.ok(trace.diagnostics.some(d => d.code === "FloatingInput" && d.pin === pin));
    assert.equal(face(trace.frames.at(-1)), expected.replaceAll(":", ""));
  }
});

test("strapping enable low or reset high on the minutes stage suppresses its carry", () => {
  for (const [pin, rail, expected] of [
    ["Minutes.3", "V1.b", "23:59:01"], ["Minutes.2", "V1.a", "23:00:01"],
  ]) {
    const c = rewire(pin, rail);
    assert.equal(advanceClock(c, 6).time, expected);
    assert.equal(face(logicTrace(c, 6 * second + 40).frames.at(-1)), expected.replaceAll(":", ""));
  }
});

test("acceleration refuses a different time base, a missing supply or conflicting carry drivers", () => {
  const parts = circuit.parts.map(p => p.id === "V2" ? { ...p, pulse: { ...p.pulse, period: 2 } } : p);
  assert.throws(() => advanceClock({ ...circuit, parts }, 6));
  assert.throws(() => advanceClock(rewire("Hours.14", "V1.b"), 6));
  assert.throws(() => advanceClock(rewire("Hours.4", "Seconds.4"), 6));
});

test("invalid times, tick counts and out-of-range or misplaced presets are rejected", () => {
  for (const value of ["", "1:23:45", "00:00", "24:00:00", "23:60:00", "02:03:60", "07:02:03 "]) {
    assert.throws(() => advanceClock(circuit, 0, value));
  }
  for (const value of [-1, 0.5, Infinity, NaN, 1_000_000_001]) {
    assert.throws(() => advanceClock(circuit, value));
  }
  for (const [id, preset] of [["Hours", 24], ["Minutes", 60], ["Seconds", -1], ["Seconds", 2.5], ["HU", 0]]) {
    const parts = bench.parts.map(item => item.part.id === id ? { ...item, part: { ...item.part, preset } } : item);
    assert.throws(() => readBoard(boardFile({ ...bench, parts })));
  }
});
