import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { frequencyResponse } from "../dist/ac.js";
import { compileBench, mountDip } from "../dist/bench.js";
import { inspect, netlist } from "../dist/circuit.js";
import { fromBoard } from "../dist/convert.js";
import { logicTrace } from "../dist/digital.js";
import { compileDrawing } from "../dist/drawing.js";
import { checkLibrary, emptyLibrary } from "../dist/library.js";
import { measure } from "../dist/measure.js";
import { boardFile, drawingFile, importFile, parseFile, printFile, readLibrary } from "../dist/portable.js";
import { keys } from "../dist/storage.js";
import { simulate } from "../dist/transient.js";

const pin = (number, name, role) => ({ number, name, role });
const ic = (id, chip) => ({ id, kind: "ic", chip });
const library = (...chips) => ({ ...emptyLibrary(), chips });
const source = { id: "V", kind: "source", volts: 5 };
const pulse = { ...source, pulse: { low: 0, period: 100e-9, duty: 0.5 } };
const rails = { "V.a": "in", "V.b": "gnd" };
const state = (bits, ...next) => ({ bits, next });
// Declaration order, alphabetic order and numeric order deliberately disagree.
const counter = {
  id: "Count4", name: "Modulo four",
  pins: [pin(10, "Q0", "output"), pin(2, "RST", "input"), pin(3, "Q1", "output"), pin(1, "CLK", "input")],
  model: { kind: "machine", version: 1, initial: "00", clock: "CLK", reset: "RST",
    states: [state("11", "00"), state("01", "10"), state("10", "11"), state("00", "01")] },
};
const bits = (pins, id) => pins[id + ".3"] + pins[id + ".10"];
const resistor = (id, a, b, ohms) => ({ id, kind: "resistor", a, b, ohms });
const divider = {
  id: "Half", name: "Half voltage",
  pins: [pin(4, "OUT", "output"), pin(2, "GND", "ground"), pin(1, "IN", "input")],
  model: { kind: "network", version: 1, nodes: ["mid"], branches: [
    resistor("R1", "IN", "mid", 500), resistor("R2", "mid", "OUT", 500), resistor("R3", "OUT", "GND", 1000),
  ] },
};
const filter = { ...divider, id: "Filter", name: "Series RLC",
  model: { ...divider.model, branches: [
    resistor("R1", "IN", "mid", 100),
    { id: "L1", kind: "inductor", a: "mid", b: "OUT", henries: 0.01 },
    { id: "C1", kind: "capacitor", a: "OUT", b: "GND", farads: 1e-6, initial: 1 },
  ] },
};
const near = (actual, expected) => assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-9,
  `expected ${expected}, got ${actual}`);

test("independent counters ignore startup and falling edges, reset asynchronously and restart on replay", () => {
  // Reset U2 between 135 and 270 ns, including the second clock edge.
  const reset = { ...source, id: "Reset", volts: 0, pulse: { low: 5, period: 270e-9, duty: 0.5 } };
  const circuit = { parts: [pulse, reset, ic("U1", counter), ic("U2", counter)], selection: null,
    connections: { ...rails, "Reset.a": "rst", "Reset.b": "gnd",
      "U1.1": "in", "U1.2": "gnd", "U2.1": "in", "U2.2": "rst" } };
  const trace = logicTrace(circuit, 310);
  assert.deepEqual(trace.diagnostics, []);
  assert.deepEqual(trace.frames.map(({ time, pins }) => [time, bits(pins, "U1"), bits(pins, "U2")]), [
    [0, "XX", "XX"], [10, "00", "00"], [50, "00", "00"], [100, "00", "00"], [110, "01", "01"],
    [135, "01", "01"], [145, "01", "00"], [150, "01", "00"], [200, "01", "00"], [210, "10", "00"],
    [250, "10", "00"], [270, "10", "00"], [300, "10", "00"], [310, "11", "01"],
  ]);
  assert.deepEqual(logicTrace(circuit, 310), trace);
  assert.equal(bits(inspect(circuit).logic.pins, "U1"), "00");
});

test("the clock samples the data index in physical pin order, excluding both control pins and supplies", () => {
  const chip = { ...counter,
    pins: [pin(11, "A", "input"), ...counter.pins, pin(4, "B", "input"),
      pin(6, "VDD", "power"), pin(5, "VSS", "ground")],
    model: { ...counter.model, initial: "11",
      states: ["00", "01", "10", "11"].map(bits => state(bits, "00", "11", "01", "10")) },
  };
  const circuit = { parts: [pulse, { ...source, id: "P" }, ic("U", chip)], selection: null,
    connections: { ...rails, "P.a": "high", "P.b": "gnd", "U.6": "high", "U.5": "gnd",
      "U.1": "in", "U.2": "gnd", "U.4": "high", "U.11": "gnd" } };
  assert.equal(bits(inspect(circuit).logic.pins, "U"), "11");
  assert.equal(bits(logicTrace(circuit, 110).frames.at(-1).pins, "U"), "01");
  delete circuit.connections["U.5"];
  const report = inspect(circuit);
  assert.ok(report.diagnostics.some(d => d.code === "MissingPower" && d.part === "U"));
  assert.equal(bits(report.logic.pins, "U"), "ZZ");
});

test("reset on the same tick as the rising clock restores a nonzero initial state", () => {
  const chip = { ...counter, model: { ...counter.model, initial: "10" } };
  const reset = { ...source, id: "Reset", pulse: { low: 0, period: 200e-9, duty: 0.25 } };
  const circuit = { parts: [pulse, reset, ic("U", chip)], selection: null,
    connections: { ...rails, "Reset.a": "rst", "Reset.b": "gnd", "U.1": "in", "U.2": "rst" } };
  const { frames } = logicTrace(circuit, 210);
  assert.deepEqual(frames.map(({ time, pins }) => [time, bits(pins, "U")]), [
    [0, "XX"], [10, "10"], [50, "10"], [100, "10"], [110, "11"], [150, "11"], [200, "11"], [210, "10"],
  ]);
});

test("a divider clocks a counter after offline library removal, on the board and its schematic copy", () => {
  const records = new Map();
  const store = { getItem: key => records.get(key) ?? null, setItem: (key, text) => records.set(key, text) };
  const save = (slot, file) => Effect.runSync(importFile(slot, printFile(file), store.getItem(keys[slot]), store));
  save("library", library(divider, counter));
  const [half, count] = readLibrary(store).library.chips;
  assert.deepEqual([half, count], [divider, counter]);
  assert.throws(() => save("library", library({ ...count, model: { ...count.model, version: 2 } })));
  assert.deepEqual(readLibrary(store).library, library(divider, counter));
  save("board", boardFile({
    boards: [{ id: "B", at: { x: 0, y: 0 }, split: false, turn: 0 }],
    parts: [{ part: pulse, a: "B.a1", b: "B.a2" }, mountDip(ic("U1", half), "B.e1"), mountDip(ic("U2", count), "B.e5")],
    jumpers: [
      { id: "W1", from: "B.j1", to: "B.a5", bends: [], color: "red" },
      { id: "W2", from: "B.b2", to: "B.a6", bends: [], color: "black" },
    ],
  }));
  save("library", emptyLibrary());
  const bench = parseFile(records.get(keys.board), emptyLibrary()).data;
  save("copy", drawingFile(fromBoard(bench)));
  const drawing = parseFile(records.get(keys.copy), emptyLibrary()).data;
  for (const circuit of [compileBench(bench).circuit, compileDrawing(drawing)]) {
    const report = inspect(circuit);
    assert.deepEqual(report.diagnostics, []);
    const reading = measure(circuit, report, "U1.4", "U1.2", "U1:R3");
    near(reading.volts, 2.5);
    near(reading.amps, 0.0025);
    near(reading.watts, 0.00625);
    const { frames, diagnostics } = logicTrace(circuit, 110);
    assert.deepEqual(diagnostics, []);
    assert.deepEqual(frames.map(({ time, pins }) => [time, pins["U2.1"], bits(pins, "U2")]), [
      [0, "1", "XX"], [10, "1", "00"], [50, "0", "00"], [100, "1", "00"], [110, "1", "01"],
    ]);
  }
});

const contacts = { ...rails, "U1.1": "in", "U1.4": "out", "U1.2": "gnd" };
test("a divider in the TTL uncertainty band identifies the actual receiving clock pin", () => {
  const circuit = { parts: [{ ...source, volts: 3 }, ic("U1", divider), ic("U2", counter)], selection: null,
    connections: { ...contacts, "U2.1": "out", "U2.2": "gnd" } };
  const report = inspect(circuit);
  near(measure(circuit, report, "U1.4", "U1.2", "U1:R3").volts, 1.5);
  assert.equal(report.logic.pins["U2.1"], "X");
  assert.deepEqual(report.diagnostics.map(d => [d.code, d.pin]), [["Indeterminate", "U2.1"]]);
});

test("cascaded dividers load each other electrically but never share private nodes or branch currents", () => {
  const circuit = { parts: [source, ic("U1", divider), ic("U2", divider)], selection: null,
    connections: { ...contacts, "U2.1": "out", "U2.4": "mid", "U2.2": "gnd" } };
  const branches = netlist(circuit);
  const privateNets = branches.filter(p => p.id.endsWith(":R1")).map(p => p.b);
  assert.equal(new Set([...privateNets, "mid", "in", "out", "gnd"]).size, 6);
  const report = inspect(circuit);
  assert.deepEqual(report.diagnostics, []);
  // U1 sees 1 kΩ in parallel with a second 2 kΩ divider.
  const top = measure(circuit, report, "U1.4", "U1.2", "U1:R1");
  const bottom = measure(circuit, report, "U2.4", "U2.2", "U2:R1");
  near(top.volts, 2);
  near(top.amps, 0.003);
  near(bottom.volts, 1);
  near(bottom.amps, 0.001);
});

test("an RLC package preserves initial conditions, branch polarity and resonance across analyses", () => {
  const [chip] = parseFile(printFile(library(filter)), emptyLibrary()).chips;
  const circuit = { parts: [source, ic("U1", chip)], connections: contacts, selection: null };
  const dc = inspect(circuit);
  assert.deepEqual(dc.diagnostics, []);
  near(measure(circuit, dc, "U1.4", "U1.2", "U1:C1").volts, 5);
  const samples = simulate(circuit, 1e-6, 30);
  near(samples[0].volts["U1:C1"], 1);
  near(samples[0].amps["U1:L1"], 0);
  near(samples[1].amps["U1:L1"], (5 - 1) / (100 + 0.01 / 1e-6 + 1e-6 / 1e-6));
  for (const { volts } of samples) near(volts["U1:R1"] + volts["U1:L1"] + volts["U1:C1"], 5);
  assert.deepEqual(simulate(circuit, 1e-6, 20, samples[10]), samples.slice(11));
  assert.deepEqual(simulate(circuit, 1e-6, 30), samples);
  const hz = 1 / (2 * Math.PI * Math.sqrt(0.01 * 1e-6));
  const [point] = frequencyResponse(circuit, "U1:C1", hz, hz, 1).points;
  near(point.gain, 1);
  near(point.phase, -90);
});

test("model versions and inert data are checked equally in libraries, boards and drawings", () => {
  const at = { x: 0, y: 0 };
  for (const chip of [counter, divider]) {
    const mount = mountDip(ic("U", chip), "B.e1");
    function files(model) {
      const part = ic("U", { ...chip, model });
      return [
        library(part.chip),
        boardFile({ boards: [{ id: "B", at, turn: 0, split: false }], parts: [{ ...mount, part }], jumpers: [] }),
        drawingFile({ symbols: [{ part, at, turn: 0 }], junctions: [], wires: [] }),
      ];
    }
    const { model } = chip;
    const key = model.kind === "machine" ? "states" : "branches";
    const [first, ...rest] = model[key];
    const parse = file => parseFile(printFile(file), emptyLibrary());
    for (const file of files(model)) assert.deepEqual(parse(file), file);
    for (const change of [
      { version: undefined }, { version: "1" }, { version: 2 }, { script: "return 1" },
      { [key]: [{ ...first, module: "./model.ts" }, ...rest] },
      model.kind === "machine" ? { clock: "Q0" } : { nodes: ["undeclared"] },
    ]) {
      for (const file of files({ ...model, ...change })) assert.throws(() => parse(file), file.kind);
    }
  }
});

test("machines need distinct input controls, known states and a complete binary transition table", () => {
  const { states } = counter.model;
  const check = patch => checkLibrary(library({ ...counter, model: { ...counter.model, ...patch } }));
  for (const patch of [
    { clock: "RST" }, { reset: "Q1" }, { clock: "Missing" }, { initial: "0X" }, { states: [] },
    { states: [...states, states[0]] }, { states: [state("0", "0")], initial: "0" },
    { states: [state("11", "11")] }, { states: [state("00", "11")] },
    { states: [state("00")] }, { states: [state("00", "00", "00")] },
  ]) assert.throws(() => check(patch), JSON.stringify(patch));
});

test("networks reject invalid terminals, disconnected branches, active parts and out-of-range values", () => {
  const { nodes, branches } = filter.model;
  const check = (patch, pins = filter.pins) =>
    checkLibrary(library({ ...filter, pins, model: { ...filter.model, ...patch } }));
  for (const patch of [
    { nodes: ["mid", "mid"] }, { nodes: ["IN", "mid"] }, { nodes: [...nodes, "unused"] },
    { branches: [] }, { branches: [...branches, branches[0]] },
    { branches: [...branches, resistor("R2", "IN", "IN", 1000)] },
    { branches: [...branches, resistor("R2", "IN", "unknown", 1000)] },
    { branches: [...branches, { ...source, a: "IN", b: "OUT" }] },
    { nodes: [...nodes, "x", "y"], branches: [...branches, resistor("R2", "x", "y", 1000)] },
  ]) assert.throws(() => check(patch), JSON.stringify(patch));
  assert.throws(() => check({}, filter.pins.map(p => p.role === "ground" ? { ...p, role: "power" } : p)));
  for (const [index, key, min, max] of [
    [0, "ohms", 1, 1e9], [1, "henries", 1e-9, 100], [2, "farads", 1e-12, 1], [2, "initial", -1000, 1000],
  ]) {
    const withValue = value => check({ branches: branches.with(index, { ...branches[index], [key]: value }) });
    for (const value of [min, max]) withValue(value);
    for (const value of [min < 0 ? min * 2 : min / 2, max * 2, NaN]) {
      assert.throws(() => withValue(value), key + " " + value);
    }
  }
});

test("solver limits count every branch in the package as well as the external supply", () => {
  const bank = count => {
    const branches = Array.from({ length: count }, (_, i) => resistor("R" + i, "IN", "OUT", 1000));
    const pins = divider.pins.filter(p => p.role !== "ground");
    return { ...divider, pins, model: { ...divider.model, nodes: [], branches } };
  };
  for (const count of [1, 32]) checkLibrary(library(bank(count)));
  assert.throws(() => checkLibrary(library(bank(33))));
  const circuit = { parts: [{ ...source, generator: { wave: "sine", hz: 1000, amplitude: 1 } }, ic("U1", bank(32))],
    connections: { ...rails, "U1.1": "in", "U1.4": "gnd" }, selection: null };
  assert.throws(() => simulate(circuit, 1e-6, 1), /32/);
  assert.throws(() => frequencyResponse(circuit, "U1:R0", 1000, 1000, 1), /32/);
});
