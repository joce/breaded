import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { checkLibrary, checkRequirements, emptyLibrary } from "../dist/library.js";
import { maxBytes, parseFile, printFile } from "../dist/portable.js";

const part = { id: "S1", kind: "switch", closed: true };
const origin = { a: "B1.j1", b: "B1.j3" };
const at = { x: 400, y: 300 };
const bends = [{ x: 200, y: 100 }];
const board = {
  kind: "board", version: 1, requires: [],
  data: {
    boards: [{ id: "B1", at, turn: 1, split: true }],
    parts: [{ part, ...origin }],
    jumpers: [{ id: "W1", from: "B1.i1", to: "B1.top+1", color: "red", bends }],
  },
};
const schematic = {
  kind: "schematic", version: 1, requires: [],
  data: {
    symbols: [{ part, origin, at, turn: 3 }],
    junctions: [{ id: "J1", at: { x: 160, y: 100 }, strip: "B1.j1" }],
    wires: [{ id: "W1", from: "S1.a", to: "J1", bends }],
  },
};

const pins = [
  { name: "Y", number: 4, role: "output" },
  { name: "VCC", number: 5, role: "power" },
  { name: "A", number: 1, role: "input" },
  { name: "GND", number: 3, role: "ground" },
  { name: "B", number: 2, role: "input" },
];
const rows = ["00", "01", "10", "11"].map(inputs => ({
  inputs, outputs: inputs === "11" ? "1" : "0",
}));
const chip = { id: "AND2", name: "Two-input AND", pins, model: { kind: "table", rows } };
const gate = (op, output, ...inputs) => ({ op, inputs, output });
const network = (...gates) => ({ ...chip, model: { kind: "gates", gates } });
const library = (...chips) => ({ kind: "library", version: 1, chips });
const parse = (file, installed = emptyLibrary()) => parseFile(JSON.stringify(file), installed);

test("readable JSON preserves both project layouts, dependencies and library definitions", () => {
  const installed = library(chip, {
    ...network(gate("not", "Y", "both"), gate("and", "both", "A", "B")), id: "NAND2",
  });
  assert.deepEqual(emptyLibrary(), library());
  for (const file of [
    installed, { ...board, requires: ["AND2"] }, { ...schematic, requires: ["NAND2", "AND2"] },
  ]) {
    const text = printFile(file);
    assert.match(text, /\n[ \t]+"kind"/);
    assert.deepEqual(JSON.parse(text), file);
    assert.deepEqual(parseFile(text, installed), file);
  }
});

test("the example library imports on its own and implements exclusive OR", async () => {
  const text = await readFile(new URL("../examples/xor.breaded.json", import.meta.url), "utf8");
  const file = parseFile(text, emptyLibrary());
  assert.equal(file.chips[0].id, "XOR");
  const outputs = Object.fromEntries(file.chips[0].model.rows.map(row => [row.inputs, row.outputs]));
  assert.deepEqual(outputs, { "00": "0", "01": "1", "10": "1", "11": "0" });
  assert.deepEqual(parseFile(printFile(file), emptyLibrary()), file);
});

test("both project types identify every missing chip and accept the matching library", () => {
  const installed = library(chip);
  assert.throws(() => checkRequirements(["and2"], installed), /and2/);
  for (const file of [board, schematic]) {
    const needs = { ...file, requires: ["AND2", "XOR", "OR2"] };
    assert.throws(() => parse(needs, installed), error =>
      error.message.includes("XOR") && error.message.includes("OR2"));
    assert.deepEqual(parse({ ...file, requires: ["AND2"] }, installed).data, file.data);
    assert.throws(() => parse({ ...file, requires: ["AND2", "AND2"] }, installed));
  }
});

test("malformed JSON, unknown versions, mismatched payloads and extra fields are rejected", () => {
  assert.throws(() => parseFile('{"kind":', emptyLibrary()));
  for (const file of [
    null, [], {}, { ...board, kind: "circuit" }, { ...board, data: schematic.data },
    { ...schematic, requires: undefined }, { ...schematic, data: { ...schematic.data, extra: 1 } },
    library({ ...chip, model: { ...chip.model, script: "return 1" } }),
  ]) assert.throws(() => parse(file));
  for (const file of [board, schematic, library()]) {
    assert.throws(() => parse({ ...file, version: 2 }));
    assert.throws(() => parse({ ...file, version: "1" }));
    assert.throws(() => parse({ ...file, extra: true }));
  }
});

test("file size is checked in UTF-8 bytes, including non-ASCII chip names", () => {
  const file = library({ ...chip, name: "Porte logique à deux entrées" });
  const text = JSON.stringify(file);
  const exact = text + " ".repeat(maxBytes - Buffer.byteLength(text));
  assert.deepEqual(parseFile(exact, emptyLibrary()), file);
  assert.throws(() => parseFile(exact + " ", emptyLibrary()), /2 MiB/);
});

test("imports enforce board placement and occupancy and schematic endpoint rules", () => {
  for (const [a, b] of [["B1.j1", "B1.j2"], ["B1.j1", "B2.j3"], ["B1.i1", "B1.i3"]]) {
    const placement = { part, a, b };
    assert.throws(() => parse({ ...board, data: { ...board.data, parts: [placement] } }));
  }
  const wire = { ...schematic.data.wires[0], from: "S1.c" };
  assert.throws(() => parse({ ...schematic, data: { ...schematic.data, wires: [wire] } }), /S1\.c/);
});

test("library IDs, names and package pins must be valid and unambiguous", () => {
  assert.throws(() => parse(library(chip, { ...chip, name: "Another AND" })), /AND2/);
  for (const changes of [
    { id: "bad.id" }, { name: "  " }, { pins: pins.filter(pin => pin.role !== "input") },
    { pins: pins.filter(pin => pin.role !== "output") },
  ]) assert.throws(() => checkLibrary(library({ ...chip, ...changes })));
  for (const change of [{ name: "B" }, { name: "A.1" }, { number: 2 }, { number: 0 },
    { number: 1.5 }, { role: "supply" }]) {
    const changed = pins.map(pin => pin.name === "GND" ? { ...pin, ...change } : pin);
    assert.throws(() => parse(library({ ...chip, pins: changed })));
  }
});

test("table rows cover every input exactly once with one binary digit per logic pin", () => {
  const table = rows => library({ ...chip, model: { kind: "table", rows } });
  assert.deepEqual(parse(table(rows.toReversed())), table(rows.toReversed()));
  assert.throws(() => parse(table(rows.slice(1))));
  for (const change of [{ inputs: "01" }, { inputs: "0" }, { inputs: "0x" },
    { outputs: 0 }, { outputs: "X" }, { outputs: "00" }]) {
    assert.throws(() => parse(table([{ ...rows[0], ...change }, ...rows.slice(1)])));
  }
});

test("gate models require valid inputs, arity and one driver per output", () => {
  for (const op of ["and", "or", "xor", "nand", "nor", "xnor"]) {
    const file = library(network(gate(op, "Y", "A", "B")));
    assert.deepEqual(parse(file), file);
  }
  const driver = gate("not", "Y", "A");
  for (const gates of [
    [gate("unknown", "Y", "A")], [gate("not", "Y", "A", "B")], [gate("or", "Y", "B")],
    [gate("not", "Y", "typo")], [gate("not", "Y", "VCC")], [gate("not", "tmp", "B")],
    [driver, gate("not", "Y", "B")], [driver, gate("not", "A", "B")],
    [driver, gate("not", "GND", "B")],
  ]) assert.throws(() => parse(library(network(...gates))));
});

test("gate feedback is rejected even when the cycle is disconnected from the output", () => {
  for (const gates of [
    [gate("not", "Y", "Y")],
    [gate("not", "Y", "tmp"), gate("and", "tmp", "Y", "A")],
    [gate("not", "Y", "A"), gate("not", "u", "v"), gate("not", "v", "u")],
  ]) assert.throws(() => parse(library(network(...gates))));
});
