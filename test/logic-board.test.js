import assert from "node:assert/strict";
import test from "node:test";
import { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { analyzeBench, checkBench, holePosition, occupiedHoles } from "../dist/bench.js";
import { workSurface } from "../dist/bench-canvas.js";
import { Act, initialBench, updateBench } from "../dist/workbench.js";

const run = (model, ...steps) => steps.reduce(updateBench, model);
const tool = tool => Act.Tool({ tool });
const hole = address => Act.Hole({ address });
const board = run(initialBench(), Act.AddBoard());
const chip = { id: "U1", kind: "ic", chip: "74LS00" };
const item = { part: chip, a: "B1.e9", b: "B1.f15" };
const pins = ["e9", "e10", "e11", "e12", "e13", "e14", "e15", "f15", "f14", "f13", "f12", "f11", "f10", "f9"]
  .map(name => "B1." + name);
const placed = run(board, tool("ic"), hole(item.a));

test("one click seats all fourteen pins and connects each to its own strip", () => {
  assert.equal(placed.selected, "U1");
  assert.equal(placed.tool, "select");
  assert.deepEqual(placed.bench.parts, [item]);
  assert.deepEqual(occupiedHoles(item), pins);
  const bench = checkBench(JSON.parse(JSON.stringify(placed.bench)));
  const result = analyzeBench(bench);
  assert.deepEqual(result.circuit.connections, result.pins);
  assert.equal(new Set(Object.values(result.pins)).size, 14);
  pins.forEach((address, i) => {
    const adjacent = address.replace(".e", ".a").replace(".f", ".j");
    assert.equal(result.pins["U1." + (i + 1)], result.holes[adjacent]);
    assert.match(run(placed, tool("jumper"), hole(address)).notice, /occupied/);
  });
  const wired = run(placed, tool("jumper"), hole("B1.g9"), hole("B1.top+1"));
  const { pins: connected, holes } = analyzeBench(wired.bench);
  assert.equal(connected["U1.14"], holes["B1.top+1"]);
  assert.notEqual(connected["U1.1"], connected["U1.14"]);
  assert.deepEqual(run(placed, Act.Undo()).bench, board.bench);
  assert.deepEqual(run(placed, Act.Undo(), Act.Redo()).bench, placed.bench);
});

test("a half turn exchanges opposite corners and moving uses pin 1 even on a rotated board", () => {
  const turned = run(placed, Act.Rotate());
  assert.deepEqual(turned.bench, run(placed, Act.Flip()).bench);
  assert.deepEqual(occupiedHoles(turned.bench.parts[0]), [...pins.slice(7), ...pins.slice(0, 7)]);
  assert.deepEqual(run(turned, Act.Rotate()).bench, placed.bench);
  const second = run(turned, Act.AddBoard(), Act.Rotate(), Act.Pick({ id: "U1" }));
  const moved = run(second, tool("move"), hole("B2.f7"));
  assert.deepEqual(moved.bench.parts, [{ part: chip, a: "B2.f7", b: "B2.e1" }]);
  assert.deepEqual(run(moved, Act.Undo()).bench, second.bench);
  const opposite = run(moved, tool("move"), hole("B2.e24"));
  assert.deepEqual(opposite.bench.parts, [{ part: chip, a: "B2.e24", b: "B2.f30" }]);
  const reused = run(opposite, tool("ic"), hole(item.a));
  assert.equal(reused.selected, "U2");
  assert.deepEqual(run(reused, Act.Delete()).bench, opposite.bench);
});

test("invalid corners, missing columns and interior collisions leave the board intact", () => {
  for (const b of ["B1.f14", "B1.e15", "B1.g15", "B1.f9", "B2.f15"]) {
    assert.throws(() => occupiedHoles({ ...item, b }), /U1\.8.*B1\.f15/);
    assert.throws(() => checkBench({ ...placed.bench, parts: [{ ...item, b }] }), /U1\.8/);
  }
  const armed = run(board, tool("ic"));
  for (const address of ["B1.a1", "B1.g9", "B1.top+3", "B1.e09", "B1.e25", "B1.f6"]) {
    const failed = run(armed, hole(address));
    assert.match(failed.notice, /U1\.1.*(row e or f|7 columns)/);
    assert.equal(failed.bench, armed.bench);
    assert.equal(failed.past, armed.past);
    assert.equal(failed.first, "");
    assert.deepEqual(run(failed, hole(item.a)).bench, placed.bench);
  }
  const wired = run(board, tool("jumper"), hole("B1.f11"), hole("B1.j12"));
  const failed = run(wired, tool("ic"), hole(item.a));
  assert.match(failed.notice, /U1\.12.*B1\.f11.*occupied/);
  const corrected = run(failed, hole("B1.e12"));
  const blocked = run(corrected, tool("move"), hole(item.a));
  assert.match(blocked.notice, /U1\.12.*occupied/);
  assert.equal(blocked.bench, corrected.bench);
  assert.equal(blocked.past, corrected.past);
  assert.match(run(corrected, tool("ic"), hole("B1.e8")).notice, /occupied by U1/);
});

test("the chip, its pin targets and meter markers follow all four board orientations", () => {
  for (const [turn, angle] of [0, 90, 180, -90].entries()) {
    const bench = { ...placed.bench, boards: [{ ...placed.bench.boards[0], turn }] };
    const meter = { ...placed.meter, open: true, red: "U1.14", black: "U1.7" };
    const { canvas } = workSurface(Html.tags, { ...placed, bench, meter });
    const nodes = [...View.nodes(View.children([canvas])[0])];
    const labeled = name => nodes.find(n => n.attrs?.["aria-label"] === name);
    const body = labeled("Select U1");
    assert.equal(body.handlers.pointerdown().id, "U1");
    assert.match(View.textOf(body), /U1\s+74LS00/);
    assert.equal(body.children[0].attrs.transform, `rotate(${angle})`);
    for (const [index, name] of [[0, "1A"], [6, "GND"], [7, "3Y"], [13, "VCC"]]) {
      const pin = labeled(`U1.${index + 1} · ${name}`);
      assert.equal(View.textOf(pin), String(index + 1));
      assert.equal(pin.handlers.pointerenter({ x: 0, y: 0 }).hover, pins[index]);
    }
    for (const [index, sign] of [[13, "+"], [6, "−"]]) {
      const { x, y } = holePosition(bench, pins[index]);
      assert.ok(nodes.some(n => n.attrs?.transform === `translate(${x} ${y})` && View.textOf(n) === sign));
    }
  }
});
