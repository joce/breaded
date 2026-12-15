import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inspect } from "../dist/circuit.js";
import { checkDrawing, compileDrawing, nets, remove } from "../dist/drawing.js";
import { readDrawing } from "../dist/portable.js";
import { wireReadings } from "../dist/wire-readings.js";

const source = { id: "V", kind: "source", volts: 5 };
const resistor = (id, ohms) => ({ id, kind: "resistor", ohms });
const wire = (id, from, to) => ({ id, from, to, bends: [] });
const example = name => readDrawing(JSON.parse(readFileSync(`examples/${name}.breaded.json`, "utf8"))).data;
const read = drawing => wireReadings(drawing, inspect(compileDrawing(drawing)), nets(drawing));

function schematic(parts, junctions, wires) {
  return checkDrawing({
    symbols: parts.map((part, i) => ({ part, at: { x: 200 * i, y: 0 }, turn: 0 })),
    junctions: junctions.map((id, i) => ({ id, at: { x: 20 * i, y: 100 } })),
    wires,
  });
}

function near(actual, expected, tolerance = 1e-10) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < tolerance,
    `expected ${expected}, got ${actual}`);
}

function check(reading, volts, amps, reason = null) {
  assert.equal(reading.reason, reason, reading.id);
  if (volts === null) assert.equal(reading.volts, null);
  else near(reading.volts, volts);
  if (amps === null) assert.equal(reading.amps, null);
  else near(reading.amps, amps);
}

test("the LED loop carries one current at three different voltages relative to return", () => {
  const drawing = example("led");
  const readings = read(drawing);
  assert.deepEqual(readings.map(({ id, from, to }) => ({ id, from, to })),
    drawing.wires.map(({ id, from, to }) => ({ id, from, to })));
  for (const [i, volts] of [5, 5, 2, 0].entries()) check(readings[i], volts, 3 / 330);
});

test("branch currents add on shared wires and change sign with the drawn direction", () => {
  const drawing = schematic([source, resistor("R1", 1000), resistor("R2", 500)], ["J", "K", "stub"], [
    wire("left", "R1.a", "J"), wire("right", "J", "R2.b"), wire("feed", "V.a", "J"),
    wire("back", "V.b", "K"), wire("tap", "J", "stub"),
    wire("first", "R1.b", "K"), wire("second", "K", "R2.a"),
  ]);
  const readings = read(drawing);
  assert.deepEqual(readings.map(r => r.id), drawing.wires.map(w => w.id));
  const [left, right, feed, back, tap, first, second] = readings;
  check(left, 5, -0.005);
  check(right, 5, 0.010);
  check(feed, 5, 0.015);
  check(back, 0, -0.015);
  check(tap, 5, 0);
  check(first, 0, 0.005);
  check(second, 0, -0.010);
});

test("a balanced bridge does not show current from cancellation noise", () => {
  const bridge = last => schematic([source, resistor("R1", 1000), resistor("R2", 2000),
    resistor("R3", 2000), resistor("R4", last)], [], [
    wire("topLeft", "V.a", "R1.a"), wire("topRight", "V.a", "R2.a"),
    wire("bottomLeft", "V.b", "R3.b"), wire("bottomRight", "V.b", "R4.b"),
    wire("left", "R1.b", "R3.a"), wire("right", "R2.b", "R4.a"),
    wire("link", "R1.b", "R2.b"),
  ]);
  assert.equal(read(bridge(4000)).at(-1).amps, 0);
  assert.ok(read(bridge(4000.001)).at(-1).amps < 0);
});

test("a tiny parallel branch retains its current even when the total rounds to the larger load", () => {
  const drawing = schematic([resistor("Rtiny", 1e18), source, resistor("Rload", 1)], [], [
    wire("in", "Rtiny.a", "V.a"), wire("out", "Rtiny.b", "V.b"),
    wire("feed", "V.a", "Rload.a"), wire("back", "Rload.b", "V.b"),
  ]);
  const [input, output, feed, back] = read(drawing);
  near(input.amps, -5e-18, 1e-30);
  near(output.amps, 5e-18, 1e-30);
  check(feed, 5, 5);
  check(back, 0, 5);
});

test("only the triangle and duplicate wires have unknown current, even on the same net", () => {
  const drawing = schematic([source, resistor("R", 1000)], ["A", "B", "C", "D", "E"], [
    wire("in", "V.a", "A"), wire("ab", "A", "B"), wire("bc", "B", "C"), wire("ac", "A", "C"),
    wire("bridge", "D", "C"), wire("one", "D", "E"), wire("two", "D", "E"),
    wire("out", "E", "R.a"), wire("return", "R.b", "V.b"),
  ]);
  const [input, ab, bc, ac, bridge, one, two, output, back] = read(drawing);
  for (const segment of [ab, bc, ac, one, two]) check(segment, 5, null, "loop");
  check(input, 5, 0.005);
  check(bridge, 5, -0.005);
  check(output, 5, 0.005);
  check(back, 0, 0.005);
});

test("opening the switch distinguishes floating wires from known zero current", () => {
  const drawing = example("led");
  drawing.symbols.find(s => s.part.kind === "switch").part.closed = false;
  const [supply, left, right, back] = read(drawing);
  check(supply, 5, 0);
  check(left, null, null, "floating");
  check(right, null, null, "floating");
  check(back, 0, 0);
});

test("an incomplete circuit or a short across the supply leaves every reading unavailable", () => {
  const drawing = example("led");
  const short = { ...drawing, wires: [...drawing.wires, wire("short", "V1.a", "V1.b")] };
  for (const broken of [remove(drawing, "W3"), short]) {
    const readings = read(broken);
    assert.equal(readings.length, broken.wires.length);
    for (const r of readings) check(r, null, null, "unavailable");
  }
});

test("logic ICs retain measured voltages without claiming wire currents", () => {
  const readings = read(example("nand"));
  check(readings.find(r => r.to === "U1.3"), 0.35, null, "unsupported");
  for (const r of readings) {
    assert.equal(r.amps, null);
    assert.equal(r.reason, "unsupported");
  }
});

test("an indeterminate logic wire is not diagnosed as floating", () => {
  const drawing = example("nand");
  const wires = drawing.wires.filter(w => w.id !== "W28" && w.id !== "W19");
  wires.push(wire("feedback", "U1.8", "U1.4"));
  const circuit = { ...drawing, wires };
  assert.ok(inspect(compileDrawing(circuit)).diagnostics.some(d => d.code === "Indeterminate"));
  check(read(circuit).at(-1), null, null, "unsupported");
});

test("a junction with an inherited property name has no spurious voltage", () => {
  const drawing = example("parallel");
  drawing.junctions.push({ id: "constructor", at: { x: 100, y: 100 } }, { id: "z", at: { x: 200, y: 100 } });
  drawing.wires.push(wire("extra", "constructor", "z"));
  check(read(checkDrawing(drawing)).at(-1), null, null, "floating");
});

test("the NPN emitter returns both collector and base current", () => {
  const drawing = example("switch");
  const report = inspect(compileDrawing(drawing));
  const { R1: collector, R2: base } = report.measurements.amps;
  assert.ok(collector > base && base > 0);
  const reversed = { ...drawing, wires: drawing.wires.map(w => ({
    ...w, from: w.to, to: w.from, bends: [...w.bends].reverse(),
  })) };
  for (const [circuit, sign] of [[drawing, 1], [reversed, -1]]) {
    const [, load, emitter, railReturn, driveReturn, , bias] = read(circuit);
    near(load.amps, sign * collector);
    near(bias.amps, sign * base);
    check(emitter, 0, sign * (collector + base));
    check(railReturn, 0, -sign * collector);
    check(driveReturn, 0, -sign * base);
  }
});

test("a passive package sums its internal currents at a loaded output pin", () => {
  const chip = {
    id: "Divider", name: "Divider",
    pins: [
      { number: 4, name: "OUT", role: "output" }, { number: 1, name: "IN", role: "input" },
      { number: 2, name: "GND", role: "ground" },
    ],
    model: { kind: "network", version: 1, nodes: [], branches: [
      { ...resistor("top", 1000), a: "IN", b: "OUT" },
      { ...resistor("bottom", 1000), a: "OUT", b: "GND" },
    ] },
  };
  const drawing = schematic([source, { id: "U", kind: "ic", chip }, resistor("R", 1000)], [], [
    wire("in", "V.a", "U.1"), wire("out", "R.a", "U.4"),
    wire("ground", "U.2", "V.b"), wire("back", "R.b", "V.b"),
  ]);
  const [input, output, ground, back] = read(drawing);
  const load = 5 / 3000;
  check(input, 5, 2 * load);
  check(output, 5 / 3, -load);
  check(ground, 0, load);
  check(back, 0, load);
});

test("a long chain of junctions preserves the current without exhausting the call stack", () => {
  const chain = Array.from({ length: 12000 }, (_, i) => "J" + i);
  const drawing = schematic([source, resistor("R", 1000)], chain, [
    ...chain.map((id, i) => wire("W" + i, chain[i - 1] ?? "V.a", id)),
    wire("end", chain.at(-1), "R.a"), wire("back", "R.b", "V.b"),
  ]);
  const readings = read(drawing);
  assert.equal(readings.length, chain.length + 2);
  for (const r of readings) check(r, r.id === "back" ? 0 : 5, 0.005);
});
