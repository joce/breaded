import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { analyzeBench } from "../dist/bench.js";
import { inspect } from "../dist/circuit.js";
import { checkDrawing, compileDrawing, nets } from "../dist/drawing.js";
import { measure } from "../dist/measure.js";
import { readBoard, readDrawing } from "../dist/portable.js";
import { probe } from "../dist/probe.js";

const example = name => JSON.parse(readFileSync(`examples/${name}.breaded.json`, "utf8"));
const board = name => readBoard(example(name + "-board")).data;
const drawing = name => readDrawing(example(name)).data;

function schematic(data) {
  const circuit = compileDrawing(checkDrawing(data));
  return { circuit, report: inspect(circuit), holes: nets(data) };
}

function check({ circuit, report, holes }, point, level, volts, basis = "logic", drive = null) {
  const value = probe(circuit, report, point, holes);
  assert.equal(value.point, point);
  assert.equal(value.reference, "V1.b");
  assert.equal(value.basis, basis, point);
  assert.equal(value.level, level, point);
  assert.equal(value.drive, drive, point);
  if (volts === null) assert.equal(value.volts, null, point);
  else assert.ok(Number.isFinite(value.volts) && Math.abs(value.volts - volts) < 1e-10,
    `${point} expected ${volts} V, got ${value.volts}`);
}

test("a NAND output agrees across its pin, wire, LED cathode and breadboard hole after a switch edit", () => {
  const d = drawing("nand"), b = board("nand");
  for (const closed of [false, true]) {
    d.symbols.find(s => s.part.id === "S1").part.closed = closed;
    b.parts.find(s => s.part.id === "S1").part.closed = closed;
    const paper = schematic(d), bench = analyzeBench(b);
    const level = closed ? "1" : "0", volts = closed ? 3.4 : 0.35;
    for (const id of ["U1.3", "W5", "D1.b"]) check(paper, id, level, volts);
    for (const id of ["U1.3", "B1.d14", "B1.e20"]) check(bench, id, level, volts);
    check(paper, "J3", closed ? "0" : "1", closed ? 0 : 5);
  }
});

test("a closed switch extends the resolved digital signal to a strip with no IC pin", () => {
  const circuit = compileDrawing(drawing("nand"));
  circuit.parts.push({ id: "S2", kind: "switch", closed: true });
  Object.assign(circuit.connections, { "S2.a": circuit.connections["U1.3"], "S2.b": "tap", "D1.b": "tap" });
  const state = { circuit, report: inspect(circuit), holes: { free: "tap" } };
  check(state, "free", "0", 0.35);
  check(state, "D1.b", "0", 0.35);
});

test("a test lead on a lone output has the same reading as the unloaded pin", () => {
  const d = drawing("nand");
  d.junctions.push({ id: "testpoint", at: { x: 200, y: 120 } });
  d.wires.push({ id: "probeLead", from: "U1.6", to: "testpoint", bends: [] });
  const paper = schematic(d);
  for (const point of ["U1.6", "probeLead", "testpoint"]) check(paper, point, "1", 3.4);
  const { circuit, report, holes } = paper;
  const meter = measure(circuit, report, "probeLead", "V1.a", "V1", holes);
  assert.ok(Math.abs(meter.volts + 1.6) < 1e-10);
  check(paper, meter.red, "1", 3.4);
});

test("removing the input jumper leaves Z on the input and X on the NAND output", () => {
  const b = board("nand");
  b.jumpers = b.jumpers.filter(w => w.id !== "W3");
  const bench = analyzeBench(b);
  for (const point of ["U1.1", "B1.a12"]) check(bench, point, "Z", null);
  for (const point of ["U1.3", "B1.d14"]) check(bench, point, "X", null);
});

test("a released transceiver pin can read a low bus while its own drive stays Z", () => {
  const bench = analyzeBench(board("bus"));
  check(bench, "Bus.2", "0", 0.35, "logic", "Z");
  check(bench, "B3.e12", "0", 0.35);
  check(bench, "Bus.18", "Z", null, "logic", "Z");
});

test("DC without a digital state uses the TTL thresholds including their endpoints", () => {
  const d = drawing("divider");
  const source = d.symbols.find(s => s.part.kind === "source").part;
  // 1 kΩ over 2 kΩ produces two thirds of the supply.
  for (const [volts, level] of [[0.8, "0"], [0.8001, "X"], [1.4, "X"], [1.9999, "X"], [2, "1"]]) {
    source.volts = volts * 1.5;
    const paper = schematic(d);
    check(paper, "W2", level, volts, "ttl");
    check(paper, "R1.b", level, volts, "ttl");
  }
});

test("a floating analog wire, a missing point and a failed solve give distinct readings", () => {
  const d = drawing("led");
  d.symbols.find(s => s.part.kind === "switch").part.closed = false;
  const paper = schematic(d);
  check(paper, "W2", "Z", null, "floating");
  check(paper, "W4", "0", 0, "ttl");
  for (const id of ["W99", "constructor", "__proto__"]) check(paper, id, null, null, "unavailable");
  d.wires.pop();
  check(schematic(d), "W1", null, null, "unavailable");
  const empty = { parts: [], connections: {}, selection: null };
  const missing = probe(empty, inspect(empty), "V1.a");
  assert.equal(missing.reference, null);
  assert.equal(missing.level, null);
  assert.equal(missing.basis, "unavailable");
});
