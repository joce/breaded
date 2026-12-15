import assert from "node:assert/strict";
import test from "node:test";
import { advice } from "../dist/advice.js";
import { traceBoard } from "../dist/board.js";
import { inspect } from "../dist/circuit.js";
import { buildLesson, layout } from "../dist/first-light.js";
import { defaults } from "../dist/lesson.js";

const explain = circuit => advice(circuit, inspect(circuit));
const supply = { id: "Battery", kind: "source", volts: 5 };
const resistor = id => ({ id, kind: "resistor", ohms: 1000 });
const contact = id => ({ id, kind: "switch", closed: true });

function wired(...branches) {
  const connections = {};
  for (const [{ id }, a, b] of branches) {
    connections[id + ".a"] = a;
    connections[id + ".b"] = b;
  }
  return { parts: branches.map(([part]) => part), connections, selection: null };
}

test("missing power and loose schematic pins name the parts to locate", () => {
  const circuit = { parts: [resistor("Load")], connections: {}, selection: null };
  const [power, loose] = explain(circuit);
  assert.match(power.message, /DC supply/);
  assert.deepEqual(power.parts, ["Load"]);
  assert.match(loose.message, /Load\.a.*Load\.b/);
  assert.deepEqual(loose.parts, ["Load"]);
});

test("removing a return jumper leaves two isolated leads even though both still touch metal", () => {
  const board = layout(false);
  const { pins } = traceBoard({ ...board, jumpers: board.jumpers.slice(0, -1) });
  const [open, floating] = explain({ ...buildLesson(defaults), connections: pins });
  assert.match(open.title, /open/i);
  assert.match(open.message, /V1\.b/);
  assert.match(open.message, /D1\.b/);
  assert.deepEqual(open.parts, ["V1", "D1"]);
  assert.match(floating.message, /undefined/);
  assert.deepEqual(floating.parts, ["D1"]);
});

test("an open switch explains the gap and floating pins without guessing LED polarity", () => {
  const notes = explain(buildLesson({ ...defaults, closed: false, reversed: true }));
  assert.equal(notes.length, 2);
  assert.match(notes[0].title, /S1.*open/i);
  assert.deepEqual(notes[0].parts, ["S1"]);
  assert.match(notes[1].title, /floating/i);
  assert.deepEqual(notes[1].parts, ["S1", "R1", "D1"]);
});

test("LED advice uses both measured pins and respects the exact turn-on threshold", () => {
  const [reversed] = explain(buildLesson({ ...defaults, reversed: true }));
  assert.match(reversed.title, /D1.*reversed/i);
  assert.match(reversed.message, /anode.*cathode/);
  assert.deepEqual(reversed.parts, ["D1"]);
  for (const volts of [1.5, 2]) {
    const [low] = explain(buildLesson({ ...defaults, volts }));
    assert.match(low.message, /more than 2 V/);
    assert.ok(low.parts.includes("D1"));
  }
  assert.deepEqual(explain(buildLesson(defaults)), []);
});

test("overcurrent advice names the LED and suggests changing its series resistance", () => {
  const [high] = explain(buildLesson({ ...defaults, ohms: 100 }));
  assert.match(high.message, /D1.*20 mA.*resist/i);
  assert.deepEqual(high.parts, ["D1", "R1"]);
  assert.deepEqual(explain(buildLesson({ ...defaults, ohms: 150 })), []);
});

test("a supply short locates the entire bypass, excluding a parallel load, in either order", () => {
  const branches = [
    [supply, "p", "g"], [resistor("Load"), "p", "g"],
    [contact("Key"), "p", "x"], [contact("Link"), "x", "g"],
  ];
  for (const order of [branches, branches.toReversed()]) {
    const [short] = explain(wired(...order));
    assert.match(short.title, /short/i);
    assert.match(short.message, /Battery/);
    assert.deepEqual(short.parts.toSorted(), ["Battery", "Key", "Link"]);
  }
  assert.deepEqual(explain(wired([supply, "p", "p"]))[0].parts, ["Battery"]);
});

test("an LED across the supply and redundant switches each get a specific repair", () => {
  const [conflict] = explain(wired([{ id: "Lamp", kind: "led", drop: 2 }, "p", "g"], [supply, "p", "g"]));
  assert.match(conflict.message, /resistor in series/);
  assert.deepEqual(conflict.parts.toSorted(), ["Battery", "Lamp"]);

  const [loop] = explain(wired([supply, "p", "g"], [resistor("Load"), "p", "x"],
    [contact("Left"), "x", "g"], [contact("Right"), "g", "x"]));
  assert.match(loop.message, /open/i);
  assert.deepEqual(loop.parts.toSorted(), ["Left", "Right"]);
});

test("a balanced bridge can have zero current through one resistor while parallel branches conduct", () => {
  const circuit = wired([supply, "p", "g"], [resistor("A"), "p", "x"], [resistor("B"), "x", "g"],
    [resistor("C"), "p", "y"], [resistor("D"), "y", "g"], [resistor("Bridge"), "x", "y"],
    [resistor("Load"), "p", "g"]);
  assert.equal(inspect(circuit).measurements.amps.Bridge, 0);
  assert.deepEqual(explain(circuit), []);
});

test("a resistor on each rail can leave no return path even when every lead is connected", () => {
  const notes = explain(wired([supply, "p", "g"], [resistor("Top"), "p", "p"], [resistor("Bottom"), "g", "g"]));
  assert.deepEqual(notes[0].parts, ["Top", "Bottom"]);
  assert.match(notes[0].title, /bypass/i);
  assert.match(notes[1].title, /return path/i);
  assert.deepEqual(notes[1].parts, ["Battery"]);
});

test("an open parallel branch does not imply a fault in the functioning LED branch", () => {
  const circuit = buildLesson(defaults);
  const branch = wired([{ ...contact("Aux"), closed: false }, "p", "x"], [resistor("Load"), "x", "0"]);
  const notes = explain({
    parts: [...circuit.parts, ...branch.parts],
    connections: { ...circuit.connections, ...branch.connections },
    selection: null,
  });
  assert.equal(notes.length, 1);
  assert.deepEqual(notes[0].parts, ["Aux"]);
});

test("unsupported supplies identify both sources without blaming the load", () => {
  const [limit] = explain(wired([supply, "p", "g"], [{ ...supply, id: "Spare" }, "p", "g"],
    [resistor("Load"), "p", "g"]));
  assert.match(limit.message, /one supply/);
  assert.deepEqual(limit.parts, ["Battery", "Spare"]);
});

test("a numerical failure does not assert a supply short or change existing diagnostics", () => {
  const circuit = wired([supply, "p", "g"], [{ ...resistor("Tiny"), ohms: 1e-308 }, "p", "g"]);
  const report = inspect(circuit);
  assert.equal(report.diagnostics[0].code, "SolverError");
  const [note] = advice(circuit, report);
  assert.doesNotMatch(note.title, /short/i);
  assert.match(note.message, /extreme/);
  assert.deepEqual(note.parts, ["Battery", "Tiny"]);
  assert.deepEqual(report, inspect(circuit));
});
