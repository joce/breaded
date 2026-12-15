import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inspect } from "../dist/circuit.js";
import { compileDrawing, nets } from "../dist/drawing.js";
import { measure } from "../dist/measure.js";
import { readBoard, readDrawing } from "../dist/portable.js";
import { analyzeBench } from "../dist/bench.js";
import { probe } from "../dist/probe.js";
import { wireReadings } from "../dist/wire-readings.js";

const input = name => readFileSync("examples/" + name + ".breaded.json", "utf8");
const cli = (name, point) => JSON.parse(execFileSync(process.execPath, ["dist/cli.js", "--probe", point, "-"], {
  input: input(name), encoding: "utf8",
}));

test("probe CLI agrees on a saved schematic and board, and identifies a missing contact", () => {
  for (const [name, point] of [["nand", "W5"], ["nand-board", "B1.d14"]]) {
    assert.deepEqual(cli(name, point), { point, reference: "V1.b", volts: 0.35, level: "0", basis: "logic", drive: null });
  }
  assert.equal(cli("nand", "missing").basis, "unavailable");
});

test("display traces do not replace the actual voltage after the series resistor", () => {
  const board = readBoard(JSON.parse(input("count-board"))).data;
  board.parts.find(p => p.part.id === "U3").part.chip = "BCD-CA";
  board.parts.find(p => p.part.id === "U4").part.chip = "SEG7-CA";
  board.jumpers.find(w => w.id === "W20").to = "B2.top+26";
  const { circuit, report, holes } = analyzeBench(board);
  assert.equal(probe(circuit, report, "R3.a", holes).level, "0");
  const contact = probe(circuit, report, "R3.b", holes);
  assert.equal(contact.volts, 3);
  assert.equal(contact.level, "1");
  assert.equal(contact.basis, "ttl");
});

test("an isolated resistor in a digital circuit floats like the adjacent empty strip", () => {
  const board = readBoard(JSON.parse(input("nand-board"))).data;
  board.jumpers = board.jumpers.filter(w => w.id !== "W14");
  const { circuit, report, holes } = analyzeBench(board);
  for (const point of ["B1.a27", "B1.a28", "R1.a"]) {
    assert.equal(probe(circuit, report, point, holes).basis, "floating");
  }
});

test("an incomplete first supply cannot serve as a logic reference", () => {
  const drawing = readDrawing(JSON.parse(input("nand"))).data;
  drawing.wires = drawing.wires.filter(w => w.id !== "W11");
  const circuit = compileDrawing(drawing);
  const result = probe(circuit, inspect(circuit), "V2.a", nets(drawing));
  assert.equal(result.reference, "V2.b");
  assert.equal(result.volts, 5);
});

test("a wire on an unloaded output agrees with the meter and ignores black lead placement", () => {
  const drawing = readDrawing(JSON.parse(input("nand"))).data;
  drawing.junctions.push({ id: "testpoint", at: { x: 20, y: 40 } });
  drawing.wires.push({ id: "lead", from: "U1.6", to: "testpoint", bends: [] });
  const circuit = compileDrawing(drawing);
  const names = nets(drawing);
  const report = inspect(circuit);
  assert.equal(wireReadings(drawing, report, names).at(-1).volts, 3.4);
  const meter = black => measure(circuit, report, "lead", black, "V1", names);
  assert.equal(meter("V1.b").volts, 3.4);
  assert.equal(meter("V1.a").volts, -1.6);
  assert.equal(probe(circuit, report, "lead", names).level, "1");
});
