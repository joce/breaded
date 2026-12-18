import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "../dist/circuit.js";
import { fromBoard } from "../dist/convert.js";
import { compileDrawing, nets, path, position, visiblePath } from "../dist/drawing.js";
import { layout } from "../dist/first-light.js";
import { Action as A, start, updateSketch } from "../dist/sketch.js";
import { Act, initialBench, updateBench } from "../dist/workbench.js";

const run = (m, ...actions) => actions.reduce(updateSketch, m);
const current = drawing => inspect(compileDrawing(drawing)).measurements.amps.R1;

function firstLight(id) {
  const { packages, jumpers } = layout(false);
  const mount = (tool, ...holes) => [Act.Tool({ tool }), ...holes.map(address => Act.Hole({ address }))];
  const { bench } = [
    Act.AddBoard(),
    ...packages.flatMap(({ holes }, i) => mount(["source", "switch", "resistor", "led"][i], ...holes)),
    ...jumpers.flatMap(({ from, to }) => mount("jumper", from, to)),
  ].reduce(updateBench, initialBench());
  const selected = run(start(fromBoard(bench)), A.Select({ id }));
  return id === "S1" ? run(selected, A.Toggle()) : selected;
}

function detour(drawing, wire, { x, y }) {
  const line = visiblePath(drawing, wire);
  assert.deepEqual(line[0], position(drawing, wire.from));
  assert.deepEqual(line.at(-1), position(drawing, wire.to));
  // Check the runs between the pin columns, including a straight stroke through the contacts.
  let index;
  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i], b = line[i + 1];
    if (Math.max(a.x, b.x) <= x - 60 || Math.min(a.x, b.x) >= x + 60) continue;
    assert.equal(a.y, b.y);
    assert.ok(Math.abs(a.y - y) > 19, wire.id + " crosses the symbol");
    if ((a.x - x) * (b.x - x) < 0) index = i;
  }
  assert.ok(index !== undefined);
  return { line, index, point: { x, y: line[index].y } };
}

for (const id of ["S1", "R1"]) {
  test("rotating First light's " + id + " twice leaves its leads visibly separate", () => {
    const before = firstLight(id);
    const rotated = run(before, A.Rotate(), A.Rotate(), A.Cancel());
    const { drawing } = rotated;
    const { at, turn } = drawing.symbols.find(s => s.part.id === id);
    assert.equal(turn, 2);
    const sides = ["a", "b"].map(pin => {
      const wire = drawing.wires.find(w => [w.from, w.to].includes(id + "." + pin));
      return Math.sign(detour(drawing, wire, at).point.y - at.y);
    });
    assert.equal(sides[0], -sides[1]);
    assert.deepEqual(drawing.wires, before.drawing.wires);
    assert.deepEqual(nets(drawing), nets(before.drawing));
    assert.ok(Math.abs(current(drawing) - (id === "S1" ? 0 : 3 / 330)) < 1e-10);
    const restored = run(rotated, A.Undo(), A.Undo()).drawing;
    assert.deepEqual(restored, before.drawing);
    for (const w of restored.wires) assert.deepEqual(visiblePath(restored, w), path(restored, w));
  });
}

test("splitting a visible detour preserves its shape and only an explicit bypass closes the loop", () => {
  const rotated = run(firstLight("S1"), A.Rotate(), A.Rotate());
  const { drawing } = rotated;
  const wire = drawing.wires.find(w => w.from === "S1.b");
  const { at } = drawing.symbols.find(s => s.part.id === "S1");
  const { line, index, point } = detour(drawing, wire, at);
  const hit = A.Down({ target: wire.id, index, point });
  const split = run(rotated, A.Tool({ tool: "junction" }), hit);
  const d = split.drawing;
  const joint = d.junctions.find(j => j.id === split.selected);
  assert.deepEqual(joint.at, point);
  const left = visiblePath(d, d.wires.find(w => w.to === joint.id));
  const right = visiblePath(d, d.wires.find(w => w.from === joint.id));
  assert.deepEqual([...left.slice(0, -1), ...right.slice(1)], line);
  assert.equal(current(d), 0);
  assert.deepEqual(run(split, A.Undo()).drawing, drawing);

  const supply = drawing.wires.find(w => w.to === "S1.a").from;
  const tapped = run(rotated, A.Endpoint({ id: supply }), hit);
  assert.deepEqual(tapped.drawing.junctions.at(-1).at, point);
  assert.ok(Math.abs(current(tapped.drawing) - 3 / 330) < 1e-10);
  assert.deepEqual(run(tapped, A.Undo()).drawing, drawing);
});

test("adjacent reversed parts leave their unrelated inner pins clear", () => {
  const m = firstLight("S1");
  const r = m.drawing.symbols.find(s => s.part.id === "R1");
  r.at.x = 400;
  const { drawing } = run(m, A.Rotate(), A.Rotate(), A.Select({ id: "R1" }), A.Rotate(), A.Rotate());
  const link = drawing.wires.find(w => w.from === "S1.b" && w.to === "R1.a");
  const line = visiblePath(drawing, link);
  for (const id of ["S1.a", "R1.b"]) {
    const { x, y } = position(drawing, id);
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      assert.ok((a.x - x) * (b.x - x) > 0 || (a.y - y) * (b.y - y) > 0, id);
    }
  }
});
