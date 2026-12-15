import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeBench, checkBench, emptyBench, holePosition, localHole, movePart, removeItem, rotatePart,
} from "../dist/bench.js";

const point = (x, y) => ({ x, y });
const board = { id: "B1", at: point(400, 300), turn: 0, split: false };
const other = { id: "B10", at: point(1150, 300), turn: 1, split: false };
const supply = { id: "V1", kind: "source", volts: 5 };
const button = { id: "S1", kind: "switch", closed: true };
const resistor = { id: "R1", kind: "resistor", ohms: 330 };
const led = { id: "D1", kind: "led", drop: 2 };
const place = (part, a, b) => ({ part, a, b });
const wire = (id, from, to, color = "green", ...bends) => ({ id, from, to, color, bends });
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9,
  `expected ${expected}, got ${actual}`);

function firstLight() {
  return checkBench({
    boards: [board],
    parts: [
      place(supply, "B1.top+5", "B1.top-2"),
      place(button, "B1.g7", "B1.g9"),
      place(resistor, "B1.c9", "B1.c17"),
      place(led, "B1.g23", "B1.g25"),
    ],
    jumpers: [
      wire("W1", "B1.top+7", "B1.i7", "red"),
      wire("W2", "B1.f9", "B1.d9"),
      wire("W3", "B1.e17", "B1.h17", "blue"),
      wire("W4", "B1.i17", "B1.i23", "yellow"),
      wire("W5", "B1.j25", "B1.top-25", "black", point(640, 410), point(640, 140)),
    ],
  });
}

test("First light measures the same four nets at the pins and unused holes", () => {
  assert.equal(analyzeBench(emptyBench()).report.measurements, null);
  const { circuit, report, holes, pins } = analyzeBench(firstLight());
  assert.deepEqual(circuit.connections, pins);
  assert.equal(new Set(Object.values(pins)).size, 4);
  assert.equal(holes["B1.top+29"], pins["S1.a"]);
  assert.equal(holes["B1.b9"], pins["S1.b"]);
  assert.equal(holes["B1.j17"], pins["D1.a"]);
  assert.equal(holes["B1.top-1"], pins["D1.b"]);
  assert.deepEqual(report.diagnostics, []);
  near(report.measurements.amps.D1, 3 / 330);
  near(report.measurements.amps.V1, -3 / 330);
  near(report.measurements.volts[holes["B1.f23"]], 2);
});

test("pulling a jumper leaves a floating LED pin until the strips are reconnected", () => {
  const original = firstLight();
  const open = removeItem(original, "W4");
  const { circuit, pins, report } = analyzeBench(open);
  assert.notEqual(pins["R1.b"], pins["D1.a"]);
  assert.deepEqual(circuit.connections, pins);
  assert.equal(Object.keys(pins).length, 8);
  assert.equal(report.measurements.amps.D1, 0);
  assert.ok(report.diagnostics.some(d => d.code === "Floating" && d.net === pins["D1.a"]));
  const repaired = checkBench({
    ...open, jumpers: [...open.jumpers, wire("W6", "B1.f17", "B1.h23")],
  });
  near(analyzeBench(repaired).report.measurements.amps.D1, 3 / 330);
  assert.equal(original.jumpers.length, 5);
  near(analyzeBench(original).report.measurements.amps.D1, 3 / 330);
});

test("rail gaps, the center trench and clockwise board turns use physical hole positions", () => {
  for (const [hole, y] of [
    ["top+7", -180], ["top-7", -160], ["j7", -110], ["f7", -30],
    ["e7", 30], ["a7", 110], ["bottom+7", 160], ["bottom-7", 180],
  ]) assert.deepEqual(localHole("B1." + hole), point(-170, y));
  assert.throws(() => localHole("B1.top+6"));
  assert.throws(() => holePosition(firstLight(), "B10.a1"));
  const positions = [point(450, 370), point(330, 350), point(350, 230), point(470, 250)];
  for (const [turn, expected] of positions.entries()) {
    const bench = { ...emptyBench(), boards: [{ ...board, turn }, other] };
    assert.deepEqual(holePosition(bench, "B1.c18"), expected);
    assert.deepEqual(holePosition(bench, "B10.c18"), point(1080, 350));
  }
});

test("an inter-board loop conducts only after bridging a split rail", () => {
  const open = checkBench({
    boards: [{ ...board, split: true }, other],
    parts: [place(supply, "B1.top+2", "B1.top-2"), place(resistor, "B10.c7", "B10.c12")],
    jumpers: [
      wire("W1", "B1.top+19", "B10.a7", "violet", point(800, 90)),
      wire("W2", "B10.e12", "B1.top-15", "blue"),
    ],
  });
  const before = analyzeBench(open);
  assert.notEqual(before.pins["V1.a"], before.pins["R1.a"]);
  near(before.report.measurements.amps.R1, 0);
  const linked = checkBench({
    ...open, jumpers: [...open.jumpers, wire("W3", "B1.top+15", "B1.top+16")],
  });
  const result = analyzeBench(linked);
  assert.equal(Object.keys(result.holes).length, 800);
  assert.equal(result.holes["B10.e7"], result.pins["V1.a"]);
  assert.equal(result.pins["V1.b"], result.pins["R1.b"]);
  near(result.report.measurements.amps.R1, 5 / 330);
  const moved = {
    ...linked, boards: [linked.boards[0], { ...other, at: point(800, 900), turn: 3 }],
    jumpers: [{ ...linked.jumpers[0], color: "red", bends: [point(700, 100), point(700, 520)] },
      ...linked.jumpers.slice(1)],
  };
  const restored = checkBench(JSON.parse(JSON.stringify(moved)));
  assert.deepEqual(restored, moved);
  assert.deepEqual(analyzeBench(restored), result);
});

test("moves preserve both lead offsets across the trench and on a rotated board", () => {
  const bench = checkBench({
    boards: [board, other], parts: [place(resistor, "B1.e7", "B1.f10")], jumpers: [],
  });
  const moved = movePart(bench, "R1", "B10.f8");
  assert.deepEqual(moved.parts, [place(resistor, "B10.f8", "B10.i11")]);
  assert.deepEqual(bench.parts, [place(resistor, "B1.e7", "B1.f10")]);
  assert.throws(() => movePart(bench, "R1", "B1.c7")); // The other lead would land in the gap.
  assert.throws(() => movePart(firstLight(), "D1", "B1.i21")); // W4 occupies i23.
});

test("a part turns about lead a or flips in place when the new hole is occupied", () => {
  const bench = firstLight();
  const free = movePart(bench, "D1", "B1.c23");
  assert.deepEqual(rotatePart(free, "D1").parts.at(-1), place(led, "B1.c23", "B1.a23"));
  const flipped = rotatePart(bench, "D1"); // A quarter turn lands in the trench.
  assert.deepEqual(flipped.parts.at(-1), place(led, "B1.g25", "B1.g23"));
  assert.deepEqual(flipped.jumpers, bench.jumpers);
  assert.equal(analyzeBench(flipped).report.measurements.amps.D1, 0);
});

test("only board deletion removes attached parts and jumpers, checking either end", () => {
  const original = firstLight();
  const survivor = place({ ...resistor, id: "R2" }, "B10.a2", "B10.a8");
  const local = wire("W8", "B10.b2", "B10.b12");
  const bench = checkBench({
    boards: [board, other], parts: [...original.parts, survivor],
    jumpers: [...original.jumpers, wire("W6", "B1.a1", "B10.a1"),
      wire("W7", "B10.a3", "B1.a3"), local],
  });
  assert.deepEqual(removeItem(bench, "R2").jumpers, bench.jumpers);
  assert.deepEqual(removeItem(bench, "B1"), { boards: [other], parts: [survivor], jumpers: [local] });
});

test("fixed-pitch parts need two terminal holes two grid units apart on one board", () => {
  const fit = (part, a, b) => checkBench({ boards: [board, other], parts: [place(part, a, b)], jumpers: [] });
  for (const part of [led, button]) {
    assert.doesNotThrow(() => fit(part, "B1.e5", "B1.c5"));
    assert.throws(() => fit(part, "B1.a1", "B1.a2"));
    assert.throws(() => fit(part, "B1.d7", "B1.f7"));
    assert.throws(() => fit(part, "B1.top+1", "B1.top+3"));
  }
  for (const part of [supply, resistor]) {
    assert.doesNotThrow(() => fit(part, "B1.top-1", "B1.e3"));
    assert.throws(() => fit(part, "B1.a1", "B10.a3"));
  }
});

test("invalid workbench data fails before a component or wire can claim a hole", () => {
  const bench = firstLight();
  for (const changes of [
    { turn: -1 }, { turn: 0.5 }, { turn: 4 }, { at: point(NaN, 0) }, { split: "false" },
  ]) assert.throws(() => checkBench({ ...bench, boards: [{ ...board, ...changes }] }));
  for (const jumper of [
    wire("B1", "B1.a1", "B1.a2"), wire("R1", "B1.a1", "B1.a2"), wire("W1", "B1.a1", "B1.a2"),
    wire("W6", "B1.a1", "B1.top+6"), wire("W6", "B1.a1", "B10.a2"),
    wire("W6", "B1.a1", "B1.c9"), wire("W6", "B1.i7", "B1.a2"),
    wire("W6", "B1.a1", "B1.a2", "orange"), wire("W6", "B1.a1", "B1.a2", "red", point(0, Infinity)),
  ]) assert.throws(() => checkBench({ ...bench, jumpers: [...bench.jumpers, jumper] }));
});
