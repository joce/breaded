import assert from "node:assert/strict";
import test from "node:test";
import { analyzeBench, baseHole, checkBench, holePosition, movePart, occupiedHoles, rotatePart } from "../dist/bench.js";
import { traceBoard } from "../dist/board.js";
import { Act, initialBench, updateBench } from "../dist/workbench.js";

const board = { id: "B1", split: false, at: { x: 0, y: 0 }, turn: 0 };
const other = { ...board, id: "B2", at: { x: 760, y: 0 }, turn: 1 };
const npn = { id: "Q1", kind: "npn", saturation: 1e-14, beta: 100, reverseBeta: 1, limit: 0.1 };
const diode = { id: "D1", kind: "diode", saturation: 1e-12, ideality: 1.5, limit: 0.02 };
const item = { part: npn, a: "B1.h7", b: "B1.h9" };
const bench = { boards: [board, other], parts: [item], jumpers: [] };
const wire = from => ({ id: "W1", from, to: "B1.a1", color: "blue", bends: [] });

test("an inline package traces collector, base and emitter in physical order", () => {
  const trace = (holes, pitch = 1) => traceBoard({
    boards: [{ id: "B1", split: false }, { id: "B2", split: false }],
    packages: [{ id: "Q1", kind: "npn", holes, pitch }], jumpers: [],
  });
  const row = ["B1.c10", "B1.c9", "B1.c8"];
  assert.deepEqual(trace(row).pins, { "Q1.a": "B1.a10", "Q1.base": "B1.a9", "Q1.b": "B1.a8" });
  assert.throws(() => trace(row, 2), /Q1/);
  for (const holes of [
    row.slice(1), [...row, "B1.c7"], ["B1.c10", "B1.c8", "B1.c9"],
    ["B1.c10", "B1.d9", "B1.c8"], ["B1.c10", "B2.c9", "B1.c8"],
    ["B1.c10", "B1.d9", "B1.e8"], ["B1.e10", "B1.f10", "B1.g10"],
    ["B1.top+1", "B1.top+2", "B1.top+3"],
  ]) assert.throws(() => trace(holes), /Q1/);
});

test("the base occupies the middle hole while the rest of its strip remains usable", () => {
  assert.deepEqual(occupiedHoles(item), ["B1.h7", "B1.h8", "B1.h9"]);
  assert.throws(() => baseHole({ ...item, a: "B1.h29", b: "B1.h31" }), /Q1/);
  assert.throws(() => baseHole({ ...item, part: diode }), /D1/);
  for (const b of ["B1.h8", "B1.h10", "B1.i9", "B1.e7", "B2.h9"]) {
    assert.throws(() => checkBench({ ...bench, parts: [{ ...item, b }] }), /Q1/);
  }
  for (const hole of occupiedHoles(item)) {
    assert.throws(() => checkBench({ ...bench, jumpers: [wire(hole)] }), /occupied/);
  }
  const { circuit, pins, holes } = analyzeBench({ ...bench, jumpers: [wire("B1.i8")] });
  assert.deepEqual(circuit.connections, pins);
  assert.deepEqual(pins, { "Q1.a": holes["B1.j7"], "Q1.base": holes["B1.c1"], "Q1.b": holes["B1.g9"] });
});

test("all four turns carry the base around the collector, including shorts along a strip", () => {
  let next = checkBench(bench);
  for (const [base, end, nets] of [["g7", "f7", 1], ["h6", "h5", 3], ["i7", "j7", 1], ["h8", "h9", 3]]) {
    next = rotatePart(next, "Q1");
    assert.deepEqual(occupiedHoles(next.parts[0]), ["B1.h7", "B1." + base, "B1." + end]);
    assert.equal(new Set(Object.values(analyzeBench(next).pins)).size, nets);
  }
  const moved = movePart(next, "Q1", "B2.c11");
  assert.equal(baseHole(moved.parts[0]), "B2.c12");
  assert.deepEqual(holePosition(moved, "B2.c12"), { x: 690, y: -70 });
  const blocked = { ...bench, jumpers: [wire("B1.g7")] };
  assert.throws(() => movePart(blocked, "Q1", "B1.g6"), /Q1\.base.*occupied/);
  assert.deepEqual(occupiedHoles(rotatePart(blocked, "Q1").parts[0]), ["B1.h9", "B1.h8", "B1.h7"]);
});

test("placing a diode or transistor over an occupied middle hole leaves the last good edit intact", () => {
  const run = (model, ...acts) => acts.reduce(updateBench, model);
  const tool = tool => Act.Tool({ tool });
  const hole = address => Act.Hole({ address });
  const placed = run(initialBench(), Act.AddBoard(), tool("npn"), hole(item.a), hole(item.b));
  assert.deepEqual(placed.bench.parts, [item]);
  const blocked = run(placed, tool("diode"), hole("B1.h8"));
  assert.match(blocked.notice, /occupied/);
  assert.equal(blocked.first, "");
  const diodeOnly = run(initialBench(), Act.AddBoard(), tool("diode"), hole("B1.h8"), hole("B1.top-17"));
  assert.deepEqual(diodeOnly.bench.parts, [{ part: diode, a: "B1.h8", b: "B1.top-17" }]);
  const failed = run(diodeOnly, tool("npn"), hole(item.a), hole(item.b));
  assert.match(failed.notice, /Q1\.base.*occupied/);
  assert.equal(failed.first, item.a);
  assert.equal(failed.bench, diodeOnly.bench);
  assert.equal(failed.past, diodeOnly.past);
  const corrected = run(failed, hole("B1.h5"));
  assert.equal(baseHole(corrected.bench.parts[1]), "B1.h6");
  assert.deepEqual(run(corrected, Act.Undo()).bench, diodeOnly.bench);
});

test("a diode uses flexible leads and keeps the cathode at b through rotation and reversal", () => {
  const placed = checkBench({ ...bench, parts: [{ part: diode, a: "B1.c12", b: "B1.c13" }] });
  assert.deepEqual(occupiedHoles(placed.parts[0]), ["B1.c12", "B1.c13"]);
  assert.deepEqual(rotatePart(placed, "D1").parts[0], { part: diode, a: "B1.c12", b: "B1.b12" });
  const flipped = updateBench({ ...initialBench(placed), selected: "D1" }, Act.Flip());
  assert.deepEqual(analyzeBench(flipped.bench).pins, { "D1.a": "B1.a13", "D1.b": "B1.a12" });
  assert.throws(() => checkBench({ ...bench, parts: [{ part: diode, a: "B1.c12", b: "B2.c13" }] }), /same board/);
});
