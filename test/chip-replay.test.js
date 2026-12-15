import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compareChips } from "../dist/compare.js";
import { checkLibrary } from "../dist/library.js";
import { start, updateSketch } from "../dist/sketch.js";
import { initialBench, updateBench } from "../dist/workbench.js";
import { Effect } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { Files } from "../dist/files.js";
import { blank } from "../dist/drawing.js";
import { draftText, drawingFile, parseFile } from "../dist/portable.js";
import { inspect } from "../dist/circuit.js";

const load = name => readFileSync("examples/" + name + ".breaded.json", "utf8");
const library = checkLibrary(JSON.parse(load("xor-pair")));
const [table, gates] = library.chips;

test("a third chip can be compared and changing either selection clears stale results", async t => {
  const third = structuredClone(table);
  third.id = "OR_Table";
  third.model.rows[3].outputs = "1";
  const memory = JSON.stringify({ ...library, chips: [table, gates, third] });
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => memory } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  await Effect.runPromise(Effect.gen(function* () {
    const ui = yield* HtmlPlay.make(Files, { project: drawingFile(blank()), copy: false, stored: null });
    const button = name => HtmlLocator.role("button", { name });
    yield* ui.click(button("Files"));
    yield* ui.click(button("IC library"));
    yield* ui.click(button("Compare"));
    assert.match(ui.root.text(), /4 of 4 inputs/);
    yield* ui.type(HtmlLocator.label("Second chip"), third.id);
    assert.doesNotMatch(ui.root.text(), /4 of 4 inputs/);
    yield* ui.click(button("Compare"));
    assert.match(ui.root.text(), /3 of 4 inputs/);
    assert.match(ui.root.text(), /At 11, XOR_Table gives 0 and OR_Table gives 1/);
    yield* ui.type(HtmlLocator.label("First chip"), gates.id);
    assert.doesNotMatch(ui.root.text(), /3 of 4 inputs/);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer())));
});

test("a draft cannot grow beyond the restorable backup size with repeated definitions", () => {
  const large = { ...table, name: "λ".repeat(60000) };
  const drawing = count => drawingFile({ ...blank(), symbols: Array.from({ length: count }, (_, i) =>
    ({ part: { kind: "ic", id: "U" + i, chip: large }, turn: 0, at: { x: i * 240, y: 40 } })) });
  assert.equal(parseFile(draftText(drawing(12)), library).data.symbols.length, 12);
  assert.equal(draftText(drawing(18)), undefined);
  const sparse = structuredClone(table);
  sparse.pins.at(-1).number = 60;
  const packageBank = drawingFile({ ...blank(), symbols: Array.from({ length: 401 }, (_, i) =>
    ({ part: { kind: "ic", id: "U" + i, chip: sparse }, turn: 0, at: { x: i * 240, y: 40 } })) });
  assert.equal(draftText(packageBank), undefined);
  assert.throws(() => parseFile(JSON.stringify(packageBank), library), /too large to draw/);
});

test("an unloaded bank of custom outputs remains probeable without analog load current", () => {
  const outputs = Array.from({ length: 59 }, (_, i) => ({ name: "Y" + i, role: "output", number: i + 2 }));
  const chip = { id: "Bank", name: "Fan out", pins: [{ name: "A", role: "input", number: 1 }, ...outputs],
    model: { kind: "table", rows: ["0", "1"].map(inputs => ({ inputs, outputs: inputs.repeat(outputs.length) })) } };
  const chips = Array.from({ length: 12 }, (_, i) => ({ kind: "ic", id: "U" + i, chip }));
  const connections = Object.fromEntries(chips.map(p => [p.id + ".1", "vcc"]));
  const report = inspect({ selection: null, connections: { ...connections, "V.a": "vcc", "V.b": "gnd" },
    parts: [{ id: "V", kind: "source", volts: 5 }, ...chips] });
  assert.deepEqual(report.diagnostics, []);
  assert.equal(report.measurements.volts["@U11.60"], 3.4);
  assert.equal(report.measurements.amps["U11.60"], 0);
  assert.equal(report.measurements.amps.V, 0);
});

test("published library and both snapshots exhaust the XOR truth table", () => {
  function run(name, ...args) {
    return JSON.parse(execFileSync(process.execPath, ["dist/cli.js", ...args, "-"], { input: load(name), encoding: "utf8" }));
  }
  const result = run("xor-pair", "--compare", table.id, gates.id);
  assert.equal(result.matches, 4);
  assert.deepEqual(result.rows.map(r => r.left), ["0", "1", "1", "0"]);
  const drawing = JSON.parse(load("xor-comparison")).data;
  assert.deepEqual(drawing.symbols.filter(p => p.part.kind === "ic").map(p => p.part.chip), library.chips);
  const trace = run("xor-comparison", "--logic", "200");
  assert.deepEqual(trace.diagnostics, []);
  const { frames } = trace;
  assert.deepEqual(frames.map(f => f.time), [0, 10, 50, 60, 100, 150, 160, 200]);
  for (const { pins } of frames) assert.equal(pins["U1.3"], pins["U2.3"]);
  const settled = [10, 60, 110, 160].map(t => frames.findLast(f => f.time <= t).pins);
  assert.deepEqual(settled.map(p => p["U1.1"] + p["U1.2"] + p["U1.3"]), ["110", "101", "011", "000"]);
});

test("comparison exposes a single changed cell and rejects vacuous comparisons", () => {
  const changed = structuredClone(library);
  changed.chips[0].model.rows[1].outputs = "0";
  const { matches, rows } = compareChips(changed, table.id, gates.id);
  assert.equal(matches, 3);
  assert.deepEqual(rows.find(r => r.left !== r.right), { inputs: "01", left: "0", right: "1" });
  assert.throws(() => compareChips(library, "Missing", table.id), /Unknown/);
  assert.throws(() => compareChips(library, table.id, table.id), /different/);
});

test("place from the library, undo and return to the standard chip tool in each editor", () => {
  const actions = (update, state, ...steps) => steps.reduce((model, message) => update(model, message), state);
  const choose = { _tag: "PlaceChip", chip: gates };
  const builtin = { _tag: "Tool", tool: "ic" };
  const undo = { _tag: "Undo" };
  const tap = { _tag: "Down", target: "", index: 0, point: { x: 400, y: 300 } };
  const placed = actions(updateSketch, start(), choose, tap);
  assert.equal(placed.filing, false);
  assert.deepEqual(placed.drawing.symbols[0].part.chip, gates);
  assert.equal(actions(updateSketch, placed, undo, builtin, tap).drawing.symbols[0].part.chip, "74LS00");
  const hole = { _tag: "Hole", address: "B1.e2" };
  const board = actions(updateBench, initialBench(), { _tag: "AddBoard" }, choose, hole);
  assert.equal(board.filing, false);
  assert.deepEqual(board.bench.parts[0].part.chip, gates);
  assert.equal(board.bench.parts[0].b, "B1.f5");
  assert.equal(actions(updateBench, board, undo, builtin, hole).bench.parts[0].part.chip, "74LS00");
  const pan = { _tag: "Tool", tool: "pan" };
  const panning = actions(updateBench, board, undo, choose, pan);
  assert.equal(actions(updateBench, panning, builtin, hole).bench.parts[0].part.chip, "74LS00");
  for (const resume of [pan, { _tag: "Cancel" }]) {
    assert.deepEqual(actions(updateBench, panning, resume, hole).bench.parts[0].part.chip, gates);
  }
});
