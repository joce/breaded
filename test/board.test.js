import assert from "node:assert/strict";
import test from "node:test";
import { traceBoard } from "../dist/board.js";

const board = { id: "B1", split: false };
const split = { ...board, split: true };
const second = { id: "B2", split: false };
const wire = (from, to) => ({ from, to });
const leads = { id: "R1", kind: "leads", holes: ["B1.b3", "B1.b8"], pitch: 5 };
const dip = { id: "U1", kind: "dip", holes: ["B1.e1", "B1.e2", "B1.f2", "B1.f1"] };
const trace = (changes = {}) => traceBoard({ boards: [board], jumpers: [], packages: [], ...changes });

test("a 400-hole board has 60 isolated five-hole strips and four independent rails", () => {
  const { holes, pins } = trace();
  assert.equal(Object.keys(holes).length, 400);
  assert.equal(Object.keys(pins).length, 0);
  const nets = new Set();
  function checkGroup(names) {
    const net = holes[names[0]];
    assert.ok(typeof net === "string" && net.length > 0, names[0]);
    assert.ok(!nets.has(net), names[0]);
    nets.add(net);
    for (const name of names) assert.equal(holes[name], net, name);
  }
  for (let column = 1; column <= 30; column++) {
    for (const rows of ["abcde", "fghij"]) {
      checkGroup([...rows].map(row => "B1." + row + column));
    }
  }
  for (const rail of ["top+", "top-", "bottom+", "bottom-"]) {
    const columns = Array.from({ length: 30 }, (_, i) => i + 1).filter(i => i % 6 !== 0);
    checkGroup(columns.map(column => "B1." + rail + column));
  }
});

test("a split breaks each rail between contacts 15 and 16 until explicitly bridged", () => {
  const { holes } = trace({ boards: [split] });
  for (const rail of ["B1.top+", "B1.top-", "B1.bottom+", "B1.bottom-"]) {
    assert.equal(holes[rail + 1], holes[rail + 15]);
    assert.notEqual(holes[rail + 15], holes[rail + 16]);
    assert.equal(holes[rail + 16], holes[rail + 29]);
  }
  const bridged = trace({ boards: [split], jumpers: [wire("B1.top+15", "B1.top+16")] });
  assert.equal(bridged.holes["B1.top+1"], bridged.holes["B1.top+29"]);
  assert.notEqual(bridged.holes["B1.top-1"], bridged.holes["B1.top-29"]);
});

test("jumpers link boards transitively without merging a resistor's terminals", () => {
  const boards = [board, second];
  const packages = [leads, { id: "V1", kind: "leads", holes: ["B2.top+1", "B2.top-1"] }];
  const jumpers = [wire("B2.top+2", "B2.c3"), wire("B2.a3", "B1.d3")];
  const isolated = trace({ boards, packages, jumpers: jumpers.slice(0, 1) });
  assert.notEqual(isolated.holes["B1.a3"], isolated.holes["B2.a3"]);
  const linked = trace({ boards, packages, jumpers });
  assert.equal(linked.pins["R1.a"], linked.holes["B1.a3"]);
  assert.equal(linked.pins["R1.a"], linked.pins["V1.a"]);
  assert.equal(linked.pins["R1.b"], linked.holes["B1.e8"]);
  assert.notEqual(linked.pins["R1.a"], linked.pins["R1.b"]);
  assert.deepEqual(trace({
    boards: boards.toReversed(), packages: packages.toReversed(), jumpers: jumpers.toReversed(),
  }), linked);
});

test("DIP numbering follows the package around the trench in either orientation", () => {
  for (const holes of [dip.holes, ["B1.f2", "B1.f1", "B1.e1", "B1.e2"]]) {
    const result = trace({ packages: [{ ...dip, holes }] });
    assert.equal(new Set(Object.values(result.pins)).size, 4);
    holes.forEach((hole, index) => assert.equal(result.pins["U1." + (index + 1)], result.holes[hole]));
  }
});

test("DIP pins must straddle one trench in order at consecutive positions", () => {
  for (const holes of [
    ["B1.e1", "B1.f1"],
    ["B1.e1", "B1.e2", "B1.f2", "B1.f1", "B1.f3"],
    ["B1.a1", "B1.a2", "B1.d2", "B1.d1"],
    ["B1.e1", "B1.e3", "B1.f3", "B1.f1"],
    ["B1.e1", "B1.e2", "B1.f1", "B1.f2"],
    ["B1.e1", "B1.e2", "B2.f2", "B2.f1"],
  ]) {
    assert.throws(() => trace({ boards: [board, second], packages: [{ ...dip, holes }] }), /U1/);
  }
});

test("physical occupancy is per hole, including jumper endpoints and IC pins", () => {
  assert.doesNotThrow(() => trace({ packages: [dip], jumpers: [wire("B1.a1", "B1.a2")] }));
  assert.throws(() => trace({ packages: [dip], jumpers: [wire("B1.f2", "B1.j7")] }), /B1\.f2/);
  assert.throws(() => trace({ jumpers: [wire("B1.a1", "B1.b2"), wire("B1.b2", "B1.c3")] }), /B1\.b2/);
  assert.throws(() => trace({ packages: [leads, { ...leads, id: "R2" }] }), /B1\.b3/);
  assert.throws(() => trace({ packages: [{ ...leads, pitch: 4 }] }), /R1/);
});

test("diagonal lead pitch tolerates only floating point roundoff", () => {
  const diagonal = { ...leads, holes: ["B1.a1", "B1.b6"], pitch: Math.sqrt(26) };
  assert.doesNotThrow(() => trace({ packages: [diagonal] }));
  assert.throws(() => trace({ packages: [{ ...diagonal, pitch: 5.1 }] }), /R1/);
});

test("unknown boards, absent contacts and duplicate IDs fail with a diagnostic", () => {
  for (const name of ["B2.a1", "B1.a0", "B1.j31", "B1.top+6", "B1.bottom-30"]) {
    assert.throws(() => trace({ jumpers: [wire("B1.f3", name)] }), error =>
      error instanceof Error && error.message.includes(name));
  }
  assert.throws(() => trace({ boards: [board, split] }), /B1/);
  assert.throws(() => trace({ packages: [leads, { ...dip, id: "R1" }] }), /R1/);
});
