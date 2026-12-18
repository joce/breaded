import assert from "node:assert/strict";
import test from "node:test";
import { pinsOf } from "../dist/circuit.js";
import { checkDrawing, compileDrawing } from "../dist/drawing.js";
import { layoutBounds, routeLayout } from "../dist/layout-router.js";

const resistor = (id, x, y, turn = 0) => ({ part: { id, kind: "resistor", ohms: 330 }, at: { x, y }, turn });
const isolated = symbols => Object.fromEntries(symbols.flatMap(s => pinsOf(s.part)).map((id, i) => [id, "B.a" + (i + 1)]));

test("a crossing has a junction only if all four terminals share a strip", () => {
  const symbols = [resistor("J1", -240, 0), resistor("W1", 240, 0), resistor("N", 0, -240, 1), resistor("S", 0, 240, 1)];
  const pins = { ...isolated(symbols), "J1.b": "B.f1", "W1.a": "B.f1", "N.b": "B.f2", "S.a": "B.f2" };
  const crossing = checkDrawing(routeLayout(symbols, pins));
  assert.deepEqual(crossing.symbols, symbols);
  assert.equal(crossing.wires.length, 6);
  assert.ok(crossing.wires.every(w => !w.bends.length));
  assert.ok(crossing.junctions.every(j => j.strip));
  const groups = compileDrawing(crossing).connections;
  assert.equal(groups["J1.b"], groups["W1.a"]);
  assert.equal(groups["N.b"], groups["S.a"]);
  assert.notEqual(groups["J1.b"], groups["N.b"]);

  const shared = checkDrawing(routeLayout(symbols, { ...pins, "N.b": "B.f1", "S.a": "B.f1" }));
  const joints = shared.junctions.filter(j => !j.strip);
  assert.equal(joints.length, 1);
  const [{ id, at }] = joints;
  assert.deepEqual(at, { x: 0, y: 0 });
  assert.equal(shared.wires.filter(w => w.from === id || w.to === id).length, 4);
});

test("rotated packages leave room for the title and every stub exits through the correct side", () => {
  const npn = { kind: "npn", id: "Q", saturation: 1e-14, beta: 100, reverseBeta: 1, limit: 0.1 };
  for (const turn of [0, 1, 2, 3]) {
    const chip = { part: { kind: "ic", id: "U", chip: "RAM16" }, at: { x: 0, y: 0 }, turn };
    const symbols = [chip, { part: npn, at: { x: 500, y: 0 }, turn }];
    const pins = isolated(symbols);
    const drawing = checkDrawing(routeLayout(symbols, pins));
    assert.equal(Object.keys(compileDrawing(drawing).connections).length, 27);
    const stub = id => drawing.junctions.find(j => j.strip === pins[id]).at;
    const { left, right, top, bottom } = layoutBounds(chip);
    assert.equal([top, right, bottom, left][turn], [-280, 280, 280, -280][turn]);
    assert.deepEqual(stub("U.1"), [
      { x: -120, y: -220 }, { x: 220, y: -120 }, { x: 120, y: 220 }, { x: -220, y: 120 },
    ][turn]);
    assert.deepEqual(stub("Q.base"), [
      { x: 500, y: -80 }, { x: 580, y: 0 }, { x: 500, y: 80 }, { x: 420, y: 0 },
    ][turn]);
  }
});

test("a pin trapped by neighboring stubs causes the entire route to be declined", () => {
  const symbols = ["L", "R"].map((id, i) => ({
    part: { kind: "ic", id, chip: "NE555" }, at: { x: 240 * i, y: 20 * i }, turn: 0,
  }));
  const pins = isolated(symbols);
  assert.equal(routeLayout(symbols, pins).junctions.length, 16);
  // L.7 sits between R.1 and R.2 in a single column of free space.
  assert.equal(routeLayout(symbols, { ...pins, "L.7": pins["R.8"] }), undefined);
});

test("rejects crowded labels, off-grid placements, excessive spans and mismatched pins", () => {
  const place = symbols => routeLayout(symbols, isolated(symbols));
  const first = resistor("R1", 0, 0);
  assert.ok(place([first, resistor("R12345", 0, 60)]));
  assert.equal(place([first, resistor("R123456", 0, 60)]), undefined);
  assert.equal(place([first, resistor("R2", 0, 101)]), undefined);
  assert.equal(place([first, resistor("R2", 1e9, 1e9)]), undefined);
  assert.equal(routeLayout([first], { "R1.a": "B.a1" }), undefined);
  assert.equal(routeLayout([first], { ...isolated([first]), "R2.a": "B.a3" }), undefined);
});
