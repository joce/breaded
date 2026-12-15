import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Effect } from "effect";
import { traceBoard } from "../dist/board.js";
import { edit, emptyCircuit } from "../dist/circuit.js";
import { buildLesson, layout, probe } from "../dist/first-light.js";
import { defaults, evaluate } from "../dist/lesson.js";

const input = readFileSync("examples/first-light.commands.json", "utf8");

test("the longest legal physical identifiers wire into the command API", () => {
  const board = "B".repeat(64);
  const id = "R".repeat(64);
  const { pins } = traceBoard({
    boards: [{ id: board, split: false }], jumpers: [],
    packages: [{ id, kind: "leads", holes: [board + ".bottom+1", board + ".j7"] }],
  });
  const circuit = Effect.runSync(edit(emptyCircuit(), [
    { _tag: "Place", part: { id, kind: "resistor", ohms: 100 } },
    ...Object.entries(pins).map(([pin, net]) => ({ _tag: "Wire", pin, net })),
  ]));
  assert.deepEqual(circuit.connections, pins);
  assert.throws(() => traceBoard({ boards: [{ id: board + "1", split: true }], jumpers: [], packages: [] }));
});

function run(mode, data) {
  return JSON.parse(execFileSync(process.execPath, ["dist/cli.js", mode, "-"], {
    input: data, encoding: "utf8",
  }));
}

test("the documented agent replay matches the circuit inferred from board contacts", () => {
  const replay = run("--commands", input);
  const physical = buildLesson(defaults);
  assert.deepEqual(replay.circuit, { ...physical, selection: "D1" });
  assert.deepEqual(replay.diagnostics, []);
  const { amps, volts, warnings } = evaluate(defaults);
  assert.deepEqual(replay.measurements, { amps, volts, warnings });
  const board = run("--trace", JSON.stringify(layout(false)));
  assert.equal(board.pins["R1.b"], board.holes["B1.i23"]);
  assert.equal(board.pins["R1.b"], board.pins["D1.a"]);
});

test("a connected but shorted supply yields a diagnostic and no stale values", () => {
  const commands = JSON.parse(input);
  commands.push({ _tag: "Disconnect", pin: "V1.a" }, { _tag: "Wire", pin: "V1.a", net: "0" });
  const { measurements, diagnostics } = run("--commands", JSON.stringify(commands));
  assert.equal(measurements, null);
  assert.equal(diagnostics[0].code, "SolverError");
  assert.match(diagnostics[0].message, /V1/);
});

test("a probe follows metal and jumpers, even when voltage is undefined", () => {
  const normal = evaluate(defaults);
  assert.equal(probe(normal, "B1.top+4").volts, 5);
  assert.equal(probe(normal, "B1.top-3").volts, 0);
  assert.equal(probe(normal, "B1.bottom-3").volts, null);
  assert.equal(probe(normal, "B1.j1").contacts.length, 5);
  assert.throws(() => probe(normal, "B1.top+6"), /Unknown contact/);
  const node = probe(normal, "B1.c17");
  assert.equal(node.volts, 2);
  assert.equal(node.contacts.length, 15);
  assert.deepEqual(node.pins, ["R1.b", "D1.a"]);
  const open = probe(evaluate({ ...defaults, closed: false }), "B1.c17");
  assert.deepEqual(open, { ...node, volts: null });
  const reverse = probe(evaluate({ ...defaults, reversed: true }), "B1.c17");
  assert.equal(reverse.volts, 5);
  assert.deepEqual(reverse.pins, ["R1.b", "D1.b"]);
});
