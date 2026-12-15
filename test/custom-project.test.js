import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { analyzeBench, checkBench, mountDip, occupiedHoles } from "../dist/bench.js";
import { edit, emptyCircuit, inspect, pinsOf } from "../dist/circuit.js";
import { fromBoard } from "../dist/convert.js";
import { logicTrace } from "../dist/digital.js";
import { compileDrawing, remove } from "../dist/drawing.js";
import { emptyLibrary } from "../dist/library.js";
import { packagePins } from "../dist/packages.js";
import { boardFile, drawingFile, importFile, parseFile, printFile, readLibrary } from "../dist/portable.js";
import { keys } from "../dist/storage.js";

const xor = {
  id: "XOR", name: "Exclusive OR",
  pins: [
    { number: 5, name: "Y", role: "output" },
    { number: 3, name: "B", role: "input" },
    { number: 1, name: "A", role: "input" },
  ],
  model: { kind: "gates", gates: [{ op: "xor", inputs: ["A", "B"], output: "Y" }] },
};
const ic = (id, chip) => ({ id, kind: "ic", chip });
const board = { id: "B", at: { x: 0, y: 0 }, turn: 0, split: false };
const source = { id: "V", kind: "source", volts: 5 };
const place = part => ({ _tag: "Place", part });
const wire = (pin, net) => ({ _tag: "Wire", pin, net });
const apply = (circuit, ...commands) => Effect.runSync(edit(circuit, commands));

test("sparse and small pin maps reserve every DIP contact, including unused positions", () => {
  const part = ic("U1", xor);
  const item = mountDip(part, "B.e1");
  assert.deepEqual(packagePins(part).map(p => p.role), ["input", "nc", "input", "nc", "output", "nc"]);
  assert.deepEqual(pinsOf(part), ["U1.1", "U1.2", "U1.3", "U1.4", "U1.5", "U1.6"]);
  assert.deepEqual(occupiedHoles(item), ["B.e1", "B.e2", "B.e3", "B.f3", "B.f2", "B.f1"]);
  const collision = { part: source, a: "B.e2", b: "B.a8" };
  assert.throws(() => checkBench({ boards: [board], parts: [item, collision], jumpers: [] }), /U1\.2/);
  const inverter = { id: "INV", name: "Inverter",
    pins: [{ number: 1, name: "A", role: "input" }, { number: 2, name: "Y", role: "output" }],
    model: { kind: "gates", gates: [{ op: "not", inputs: ["A"], output: "Y" }] } };
  const small = ic("U1", inverter);
  assert.deepEqual(packagePins(small).map(p => p.role), ["input", "output", "nc", "nc"]);
  const wired = apply(emptyCircuit(), place(part), wire("U1.5", "result"));
  assert.throws(() => apply(wired, { _tag: "Configure", part: small }));
  assert.deepEqual(apply(wired, { _tag: "Remove", id: "U1" }), emptyCircuit());
});

test("two offline instances retain independent inputs through library removal and schematic conversion", () => {
  const records = new Map();
  const store = { getItem: key => records.get(key) ?? null, setItem: (key, text) => records.set(key, text) };
  const save = (slot, file) => Effect.runSync(importFile(slot, printFile(file), store.getItem(keys[slot]), store));
  save("library", { ...emptyLibrary(), chips: [xor] });
  const [chip] = readLibrary(store).library.chips;
  assert.deepEqual(chip, xor);
  // The supply drives U1 with 10. Both inputs of the reversed U2 share its positive strip.
  save("board", boardFile({
    boards: [board], parts: [
      { part: source, a: "B.a1", b: "B.a3" },
      mountDip(ic("U1", chip), "B.e1"), mountDip(ic("U2", chip), "B.f6"),
    ],
    jumpers: [
      { id: "W1", from: "B.b1", to: "B.g6", bends: [], color: "red" },
      { id: "W2", from: "B.c1", to: "B.g4", bends: [], color: "red" },
    ],
  }));
  save("library", emptyLibrary());
  const bench = parseFile(records.get(keys.board), emptyLibrary()).data;
  const { report } = analyzeBench(bench);
  assert.deepEqual(report.diagnostics, []);
  assert.equal(report.logic.pins["U1.5"], "1");
  assert.equal(report.logic.pins["U2.5"], "0");
  save("copy", drawingFile(fromBoard(bench)));
  const drawing = parseFile(records.get(keys.copy), emptyLibrary()).data;
  const u2 = drawing.symbols.find(s => s.part.id === "U2");
  assert.deepEqual(u2.origin.holes, ["B.f6", "B.f5", "B.f4", "B.e4", "B.e5", "B.e6"]);
  assert.deepEqual(u2.part.chip, xor);
  assert.deepEqual(inspect(compileDrawing(drawing)).logic, report.logic);
  const edited = inspect(compileDrawing(remove(drawing, "U2")));
  assert.deepEqual(edited.diagnostics, []);
  assert.equal(edited.logic.pins["U1.5"], "1");
  assert.equal(edited.logic.pins["U2.5"], undefined);
  assert.equal(analyzeBench(bench).report.logic.pins["U2.5"], "0");
});

test("placing a revised definition with the same library ID leaves the first instance unchanged", () => {
  const revision = op => ({ ...xor, model: { kind: "gates", gates: [{ op, inputs: ["A", "A"], output: "Y" }] } });
  const first = apply(emptyCircuit(), place(ic("U1", revision("xor"))));
  const { logic, diagnostics } = inspect(apply(first, place(ic("U2", revision("xnor")))));
  // With no external source, A is floating, but A XOR A is low for both possible values.
  assert.equal(logic.pins["U1.5"], "0");
  assert.equal(logic.pins["U2.5"], "1");
  assert.deepEqual(diagnostics.map(d => [d.code, d.pin]), [
    ["FloatingInput", "U1.1"], ["FloatingInput", "U1.3"],
    ["FloatingInput", "U2.1"], ["FloatingInput", "U2.3"],
  ]);
});

test("a malformed embedded chip cannot bypass validation via commands or either project format", () => {
  const placement = mountDip(ic("U1", xor), "B.e1");
  for (const chip of [
    { ...xor, pins: [...xor.pins, { name: "VDD", role: "power", number: 2 }] },
    { ...xor, model: { kind: "gates", gates: [{ op: "not", inputs: ["Y"], output: "Y" }] } },
    { ...xor, model: { kind: "table", rows: [{ inputs: "00", outputs: "0" }] } },
  ]) {
    const part = ic("U1", chip);
    assert.throws(() => apply(emptyCircuit(), place(part)));
    const bench = { boards: [board], parts: [{ ...placement, part }], jumpers: [] };
    const drawing = { symbols: [{ part, at: board.at, turn: 0 }], junctions: [], wires: [] };
    for (const file of [boardFile(bench), drawingFile(drawing)]) {
      assert.throws(() => parseFile(printFile(file), emptyLibrary()));
    }
  }
});

const adder = {
  id: "Adder", name: "Half adder", pins: [
    ...xor.pins, { number: 6, name: "VDD", role: "power" },
    { number: 2, name: "VSS", role: "ground" }, { number: 4, name: "Carry", role: "output" },
  ],
};
const table = { kind: "table", rows: [
  { inputs: "00", outputs: "00" }, { inputs: "01", outputs: "01" },
  { inputs: "10", outputs: "01" }, { inputs: "11", outputs: "10" },
] };
const gates = { kind: "gates", gates: [
  { op: "and", inputs: ["either", "notBoth"], output: "Y" },
  { op: "not", inputs: ["Carry"], output: "notBoth" },
  { op: "or", inputs: ["A", "B"], output: "either" },
  { op: "and", inputs: ["A", "B"], output: "Carry" },
] };
function powered(model, volts = 5) {
  return apply(emptyCircuit(),
    place(ic("U1", { ...adder, model })), place({ ...source, volts }),
    place({ ...source, id: "P", pulse: { low: 0, period: 100e-9, duty: 0.3 } }),
    wire("V.a", "high"), wire("V.b", "low"), wire("P.a", "clock"), wire("P.b", "low"),
    wire("U1.6", "high"), wire("U1.2", "low"), wire("U1.1", "clock"), wire("U1.3", "high"));
}

test("a powered half adder delays both outputs by one 10 ns stage for either model", () => {
  for (const model of [table, gates]) {
    const { frames, diagnostics } = logicTrace(powered(model), 110);
    assert.deepEqual(diagnostics, []);
    assert.deepEqual(frames.map(({ time, pins }) => [time, pins["U1.1"], pins["U1.4"] + pins["U1.5"]]), [
      [0, "1", "XX"], [10, "1", "10"], [30, "0", "10"], [40, "0", "01"],
      [100, "1", "01"], [110, "1", "10"],
    ]);
  }
});

test("missing or invalid power leaves every output undriven and identifies the custom supply pins", () => {
  for (const circuit of [
    powered(table, 4.74), powered(gates, 5.26),
    apply(powered(gates), { _tag: "Disconnect", pin: "U1.2" }),
    apply(powered(table), { _tag: "Disconnect", pin: "U1.6" }),
  ]) {
    const { logic, diagnostics } = inspect(circuit);
    const warning = diagnostics.find(d => d.code === "MissingPower");
    assert.match(warning.message, /U1\.6.*VDD/);
    assert.match(warning.message, /U1\.2.*VSS/);
    assert.equal(logic.pins["U1.4"], "Z");
    assert.equal(logic.pins["U1.5"], "Z");
  }
});
