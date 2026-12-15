import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "../dist/circuit.js";
import {
  blank, checkDrawing, compileDrawing, nets, path, remove, split, terminal,
} from "../dist/drawing.js";

const point = (x, y) => ({ x, y });
const symbol = (part, x, y, turn = 0) => ({ part, at: point(x, y), turn });
const wire = (id, from, to, ...bends) => ({ id, from, to, bends });
const read = drawing => inspect(compileDrawing(drawing));
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9,
  `expected ${expected}, got ${actual}`);

function firstLight() {
  return checkDrawing({
    ...blank(),
    symbols: [
      symbol({ id: "V1", kind: "source", volts: 5 }, 100, 200, 1),
      symbol({ id: "S1", kind: "switch", closed: true }, 260, 80),
      symbol({ id: "R1", kind: "resistor", ohms: 330 }, 460, 80),
      symbol({ id: "D1", kind: "led", drop: 2 }, 620, 200, 1),
    ],
    wires: [
      wire("W1", "V1.a", "S1.a", point(100, 80)),
      wire("W2", "S1.b", "R1.a"),
      wire("W3", "R1.b", "D1.a", point(620, 80)),
      wire("W4", "D1.b", "V1.b", point(620, 320), point(100, 320)),
    ],
  });
}

test("from an empty page to a powered LED with four distinct nets", () => {
  assert.equal(read(blank()).measurements, null);
  const drawing = firstLight();
  const groups = nets(drawing);
  assert.equal(new Set(Object.values(groups)).size, 4);
  for (const { id, from, to } of drawing.wires) {
    assert.ok(groups[id]);
    assert.equal(groups[from], groups[id]);
    assert.equal(groups[to], groups[id]);
  }
  const { measurements, diagnostics } = read(drawing);
  assert.deepEqual(diagnostics, []);
  near(measurements.amps.D1, 3 / 330);
  near(measurements.amps.V1, -3 / 330);
});

test("rotating and moving a symbol keeps wires attached to named pins and preserves bends", () => {
  const drawing = firstLight();
  const resistor = drawing.symbols[2];
  const positions = [
    [point(400, 80), point(520, 80)],
    [point(460, 20), point(460, 140)],
    [point(520, 80), point(400, 80)],
    [point(460, 140), point(460, 20)],
  ];
  for (const [turn, expected] of positions.entries()) {
    assert.deepEqual(["a", "b"].map(pin => terminal({ ...resistor, turn }, pin)), expected);
  }
  const moved = {
    ...drawing,
    symbols: drawing.symbols.map(s => s === resistor ? { ...s, at: point(440, 180), turn: 3 } : s),
  };
  assert.deepEqual(path(moved, moved.wires[2]), [point(440, 120), point(620, 80), point(620, 140)]);
  assert.deepEqual(compileDrawing(moved), compileDrawing(drawing));
});

test("crossings are insulated, even when one wire has a junction at the crossing", () => {
  const drawing = firstLight();
  // The return wire crosses W2 at x=360 and W1 at x=160.
  const crossed = checkDrawing({
    ...drawing,
    wires: [...drawing.wires.slice(0, 3), wire("W4", "D1.b", "V1.b",
      point(620, 320), point(360, 320), point(360, 20), point(160, 20), point(160, 320), point(100, 320))],
  });
  const marked = split(crossed, "W1", 1, point(160, 80), "J1", "W5");
  const groups = nets(marked);
  assert.equal(groups.J1, groups.W1);
  assert.equal(groups.J1, groups.W5);
  assert.notEqual(groups.J1, groups.W4);
  assert.notEqual(groups.W2, groups.W4);
  near(read(marked).measurements.amps.D1, 3 / 330);
});

test("splitting bent wires supports a parallel branch and removing the junction cuts it", () => {
  const original = firstLight();
  const top = split(original, "W1", 1, point(160, 80), "J1", "W5");
  const both = split(top, "W4", 1, point(160, 320), "J2", "W6");
  const branched = checkDrawing({
    ...both,
    symbols: [...both.symbols, symbol({ id: "R2", kind: "resistor", ohms: 1000 }, 160, 200, 1)],
    wires: [...both.wires, wire("W7", "J1", "R2.a"), wire("W8", "R2.b", "J2")],
  });
  const { amps } = read(branched).measurements;
  near(amps.D1, 3 / 330);
  near(amps.R2, 5 / 1000);
  near(amps.V1, -(3 / 330 + 5 / 1000));
  const cut = remove(branched, "J1");
  assert.equal(cut.wires.length, 5);
  assert.ok(cut.wires.every(w => w.from !== "J1" && w.to !== "J1"));
  assert.equal(read(cut).measurements, null);
  assert.equal(original.wires.length, 4);
  assert.equal(branched.wires.length, 8);
});

test("a wire stub is traceable but leaves the only attached terminal electrically open", () => {
  const drawing = split(firstLight(), "W2", 0, point(360, 80), "J1", "W5");
  const cut = remove(drawing, "R1");
  const stub = cut.wires.find(w => w.from === "S1.b" || w.to === "S1.b");
  const groups = nets(cut);
  assert.ok(groups[stub.id]);
  assert.equal(groups[stub.id], groups.J1);
  assert.equal(groups.J1, groups["S1.b"]);
  assert.ok(cut.wires.every(w => ![w.from, w.to].some(pin => pin.startsWith("R1."))));
  const { measurements, diagnostics } = read(cut);
  assert.equal(measurements, null);
  assert.ok(diagnostics.some(d => d.pin === "S1.b"));
});

test("repairing an open or a short restores measurements", () => {
  const drawing = firstLight();
  const open = remove(drawing, "W2");
  const report = read(open);
  assert.equal(report.measurements, null);
  assert.ok(report.diagnostics.some(d => d.pin === "R1.a"));
  const repaired = checkDrawing({ ...open, wires: [...open.wires, drawing.wires[1]] });
  near(read(repaired).measurements.amps.D1, 3 / 330);
  const short = checkDrawing({ ...repaired, wires: [...repaired.wires, wire("W5", "V1.a", "V1.b")] });
  assert.equal(read(short).measurements, null);
  assert.ok(read(short).diagnostics.some(d => d.code === "SolverError"));
  near(read(remove(short, "W5")).measurements.amps.D1, 3 / 330);
});

test("invalid coordinates, inconsistent identifiers and bad wire endpoints are rejected", () => {
  const drawing = firstLight();
  for (const wireToAdd of [
    wire("W1", "V1.a", "D1.a"), wire("R1", "S1.b", "V1.a"),
    wire("W5", "V1.a", "V1.a"), wire("W5", "V1.a", "J8"),
    wire("W5", "R1.c", "V1.b"), wire("W5", "W1", "R1.a"),
    wire("W5", "V1.a", "R1.b", point(NaN, 20)),
  ]) {
    assert.throws(() => checkDrawing({ ...drawing, wires: [...drawing.wires, wireToAdd] }));
  }
  assert.throws(() => checkDrawing({ ...drawing, junctions: [{ id: "V1", at: point(100, 100) }] }));
  const [source] = drawing.symbols;
  for (const changes of [{ turn: -1 }, { turn: 0.5 }, { turn: 4 }, { at: point(Infinity, 20) }]) {
    assert.throws(() => checkDrawing({ ...blank(), symbols: [{ ...source, ...changes }] }));
  }
});
