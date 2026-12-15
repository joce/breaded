import assert from "node:assert/strict";
import test from "node:test";
import { analyzeBench, checkBench, removeItem } from "../dist/bench.js";
import { inspect } from "../dist/circuit.js";
import { fromBoard } from "../dist/convert.js";
import { checkDrawing, compileDrawing, nets, remove } from "../dist/drawing.js";
import { layout } from "../dist/first-light.js";
import { Action as A, start, updateSketch } from "../dist/sketch.js";

const board = { id: "B1", at: { x: 400, y: 300 }, turn: 0, split: false };
const supply = { id: "V1", kind: "source", volts: 5 };
const resistor = { id: "R1", kind: "resistor", ohms: 330 };
const mount = (part, a, b) => ({ part, a, b });
const jumper = (id, from, to) => ({ id, from, to, color: "green", bends: [] });
const near = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-9,
  `${label}: expected ${expected}, got ${actual}`);

function firstLight(reversed = false) {
  const { packages, jumpers } = layout(reversed);
  const parts = {
    V1: supply, S1: { id: "S1", kind: "switch", closed: true },
    R1: resistor, D1: { id: "D1", kind: "led", drop: 2 },
  };
  return checkBench({
    boards: [board],
    parts: packages.map(({ id, holes }) => mount(parts[id], ...holes)),
    jumpers: jumpers.map(({ from, to }, i) => jumper("W" + (i + 1), from, to)),
  });
}

function verify(bench) {
  const before = structuredClone(bench);
  const { holes, pins, report: physical } = analyzeBench(bench);
  const drawing = fromBoard(bench);
  assert.deepEqual(bench, before);
  // The saved drawing must validate with unique IDs and resolvable wire ends.
  assert.deepEqual(checkDrawing(JSON.parse(JSON.stringify(drawing))), drawing);
  assert.equal(drawing.symbols.length, bench.parts.length);
  for (const { part, a, b } of bench.parts) {
    const symbol = drawing.symbols.find(s => s.part.id === part.id);
    assert.deepEqual(symbol.part, part);
    assert.notEqual(symbol.part, part);
    assert.deepEqual(symbol.origin, { a, b });
  }
  // The selectable rectangles in symbolGlyph are 98 by 94, in either orientation.
  for (const [i, s] of drawing.symbols.entries()) {
    for (const t of drawing.symbols.slice(i + 1)) {
      assert.ok(Math.abs(s.at.x - t.at.x) >= 98 || Math.abs(s.at.y - t.at.y) >= 94,
        `${s.part.id} overlaps ${t.part.id}`);
    }
  }

  const circuit = compileDrawing(drawing);
  const report = inspect(circuit);
  const terminals = Object.keys(pins);
  const traced = nets(drawing);
  for (const { id, strip } of drawing.junctions) {
    const pin = terminals.find(name => traced[name] === traced[id]);
    assert.ok(pin, "orphan junction " + id);
    if (strip !== undefined) assert.equal(holes[strip], pins[pin], id);
  }
  for (const groups of [traced, circuit.connections]) {
    for (const a of terminals) {
      assert.ok(groups[a], "missing " + a);
      for (const b of terminals) {
        assert.equal(groups[a] === groups[b], pins[a] === pins[b], `${a} and ${b}`);
      }
    }
  }
  // Compare warnings by the pins they affect, irrespective of generated net names.
  const issues = (result, groups) => result.diagnostics.map(({ code, part, net }) =>
    [code, part, terminals.filter(pin => groups[pin] === net)]).sort();
  assert.deepEqual(issues(report, circuit.connections), issues(physical, pins));
  const actual = report.measurements, expected = physical.measurements;
  if (expected === null) {
    assert.equal(actual, null);
  } else {
    assert.ok(actual, "expected measurements");
    for (const pin of terminals) {
      const volts = actual.volts[circuit.connections[pin]];
      const reference = expected.volts[pins[pin]];
      if (reference === undefined) assert.equal(volts, undefined, pin);
      else near(volts, reference, pin);
    }
    for (const [id, amps] of Object.entries(expected.amps)) near(actual.amps[id], amps, id);
  }
  return { drawing, report };
}

test("First light preserves physical pin order and signed readings even with reversed leads", () => {
  const bench = firstLight();
  const { drawing, report } = verify(bench);
  near(report.measurements.amps.V1, -3 / 330, "supply");
  near(report.measurements.amps.D1, 3 / 330, "LED");
  assert.deepEqual(fromBoard(bench), drawing);
  verify({
    ...bench, parts: bench.parts.toReversed(),
    jumpers: bench.jumpers.toReversed().map(w => ({ ...w, from: w.to, to: w.from })),
  });
  assert.equal(verify(firstLight(true)).report.measurements.amps.D1, 0);
  const open = firstLight();
  open.parts.find(item => item.part.id === "S1").part.closed = false;
  assert.equal(verify(open).report.measurements.amps.D1, 0);
});

test("the loop through a second rotated board needs the same split rail bridge", () => {
  const open = checkBench({
    boards: [{ ...board, split: true }, { ...board, id: "B10", turn: 1, at: { x: 1200, y: 300 } }],
    parts: [mount(supply, "B1.top+2", "B1.top-2"), mount(resistor, "B10.c1", "B10.c9")],
    jumpers: [jumper("W1", "B1.top+20", "B10.e9"), jumper("W2", "B10.e1", "B1.top-5")],
  });
  near(verify(open).report.measurements.amps.R1, 0, "open");
  const linked = checkBench({ ...open, jumpers: [...open.jumpers, jumper("W3", "B1.top+15", "B1.top+16")] });
  near(verify(linked).report.measurements.amps.R1, -5 / 330, "bridged");
});

test("both parallel branches have explicit junctions even when parts claim J1 and W1", () => {
  const { drawing, report } = verify(checkBench({
    boards: [board], jumpers: [],
    parts: [
      mount(supply, "B1.a1", "B1.a9"),
      mount({ ...resistor, id: "J1" }, "B1.b1", "B1.b9"),
      mount({ ...resistor, id: "W1", ohms: 1000 }, "B1.c9", "B1.c1"),
    ],
  }));
  const groups = nets(drawing);
  for (const pin of ["V1.a", "V1.b"]) {
    assert.ok(drawing.junctions.some(({ id }) => groups[id] === groups[pin] &&
      drawing.wires.filter(w => w.from === id || w.to === id).length >= 3), pin);
  }
  near(report.measurements.amps.W1, -0.005, "reversed resistor");
  near(report.measurements.amps.V1, -(5 / 330 + 0.005), "parallel supply");
});

test("a lone LED pin on a floating strip becomes disconnected when its wire is cut", () => {
  const { drawing, report } = verify(removeItem(firstLight(), "W4"));
  assert.equal(report.measurements.amps.D1, 0);
  assert.ok(report.diagnostics.some(d => d.code === "Floating"));
  const wire = drawing.wires.find(w => w.from === "D1.a" || w.to === "D1.a");
  const cut = inspect(compileDrawing(remove(drawing, wire.id)));
  assert.equal(cut.measurements, null);
  assert.ok(cut.diagnostics.some(d => d.code === "MissingPin" && d.pin === "D1.a"));
});

test("saved origins and isolated strip references require full, valid hole addresses", () => {
  const drawing = fromBoard(removeItem(firstLight(), "W4"));
  const invalid = structuredClone(drawing);
  invalid.symbols[0].origin.a = "a2";
  assert.throws(() => checkDrawing(invalid));
  const strip = drawing.junctions.find(j => j.strip);
  strip.strip = "B1.top+6"; // No physical contact in a rail gap.
  assert.throws(() => checkDrawing(drawing));
});

test("both supply leads on one strip still report a short", () => {
  const { report } = verify(checkBench({
    boards: [board], parts: [mount(supply, "B1.c3", "B1.d3")], jumpers: [],
  }));
  assert.equal(report.diagnostics[0].code, "SolverError");
  assert.match(report.diagnostics[0].message, /short/i);
});

test("an LED exactly at its forward drop stays off regardless of part order", () => {
  const parts = [
    mount({ ...supply, volts: 2 }, "B1.a1", "B1.a3"),
    mount({ ...resistor, ohms: 0.5 }, "B1.b3", "B1.a5"),
    mount({ ...resistor, id: "R2", ohms: 0.5 }, "B1.b1", "B1.b5"),
    mount({ ...resistor, id: "R3", ohms: 0.25 }, "B1.c5", "B1.c7"),
    mount({ kind: "led", id: "D1", drop: 2 }, "B1.c1", "B1.c3"),
  ];
  for (const order of [parts, parts.toSorted((a, b) => a.part.id.localeCompare(b.part.id))]) {
    const { drawing, report } = verify(checkBench({ boards: [board], jumpers: [], parts: order }));
    assert.deepEqual(drawing.symbols.map(s => s.part.id), order.map(p => p.part.id));
    near(report.measurements.amps.V1, -2, "source");
    assert.equal(report.measurements.amps.D1, 0);
  }
});

test("moving, changing and removing a generated symbol leaves the bench intact", () => {
  const bench = firstLight(), before = structuredClone(bench);
  const drawing = fromBoard(bench);
  const changed = [A.Select({ id: "R1" }), A.Nudge({ delta: { x: 40, y: 20 } }),
    A.Rotate(), A.SetValue({ value: 100 })].reduce(updateSketch, start(drawing));
  const edited = changed.drawing.symbols.find(s => s.part.id === "R1");
  assert.notDeepEqual(edited.at, drawing.symbols.find(s => s.part.id === "R1").at);
  assert.deepEqual(edited.origin, { a: "B1.c9", b: "B1.c17" });
  near(inspect(compileDrawing(changed.drawing)).measurements.amps.D1, 0.03, "edited");
  const cut = updateSketch(changed, A.Delete());
  assert.equal(inspect(compileDrawing(cut.drawing)).measurements, null);
  assert.deepEqual(bench, before);
  near(analyzeBench(bench).report.measurements.amps.D1, 3 / 330, "original");
});
