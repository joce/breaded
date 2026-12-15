import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileBench } from "../dist/bench.js";
import { inspect } from "../dist/circuit.js";
import { fromBoard } from "../dist/convert.js";
import { logicTrace } from "../dist/digital.js";
import { compileDrawing } from "../dist/drawing.js";
import { packagePins, pinOffset } from "../dist/packages.js";
import { boardFile, drawingFile, readBoard, readDrawing } from "../dist/portable.js";

// Numbered contacts from the teaching carrier pinouts, independently
// of the simulator's pin and drawing helpers.
const base = ["e", "d", "COM", "c", "DP", "b", "a", "COM", "f", "g"];
const layouts = [
  [9, [...base, "h", "i"]],
  [14, [...base, ..."hijklmn", "NC"]],
  [16, [...base, ..."hijklmnoq", "NC"]],
];
const types = ["CC", "CA"];
const cli = (file, until) => JSON.parse(execFileSync(process.execPath,
  ["dist/cli.js", "--logic", String(until), "-"], { input: JSON.stringify(file) }));
const letter = name => name === "DP" ? "p" : name;
const period = pin => 300 + pin * 10;

// The first 5 ns pulse lights every bar. On their first repetition,
// successive sources pulse 10 ns apart, isolating each physical LED.
function scan(size, names) {
  const boards = [], parts = [], jumpers = [];
  const wire = (id, from, to) => jumpers.push({ id, from, to, bends: [], color: "green" });
  for (const [i, id] of types.entries()) {
    const board = "B" + i, prefix = board + ".";
    const half = names.length / 2;
    boards.push({ id: board, at: { x: i * 780, y: 0 }, turn: 0, split: false });
    parts.push({ part: { id, kind: "ic", chip: "SEG" + size + "-" + id },
      a: prefix + "e1", b: prefix + "f" + half });
    const anode = id === "CA";
    const on = anode ? 0 : 5;
    wire("Ground" + i, prefix + "top-25", prefix + "bottom-25");
    for (const [index, name] of names.entries()) {
      const pin = index + 1;
      const col = pin <= half ? pin : names.length + 1 - pin;
      const strip = prefix + (pin <= half ? "a" : "j") + col;
      if (name === "COM") {
        if (pin === (anode ? 8 : 3)) wire("Common" + id, strip, prefix + (anode ? "top+29" : "top-29"));
        continue;
      }
      if (name === "NC") {
        wire("Unused" + id, strip, prefix + "top+27");
        continue;
      }
      const rail = prefix + (pin <= half ? "bottom-" : "top-") + (col < 6 ? col : col + 1);
      const ns = period(pin);
      parts.push({ part: { kind: "source", id: "V" + id + pin, volts: on,
        pulse: { low: 5 - on, duty: 5 / ns, period: ns * 1e-9 } },
        a: prefix + (pin <= half ? "b" : "i") + (10 + col), b: rail });
      parts.push({ part: { kind: "resistor", id: "R" + id + pin, ohms: 330 },
        a: prefix + (pin <= half ? "a" : "j") + (10 + col), b: strip });
    }
  }
  parts.push({ part: { id: "V", kind: "source", volts: 5 }, a: "B0.top+23", b: "B0.top-23" });
  wire("Power", "B0.top+26", "B1.top+26");
  wire("Return", "B0.top-26", "B1.top-26");
  return { boards, parts, jumpers };
}

function bothViews(bench) {
  const board = readBoard(boardFile(bench));
  const drawing = readDrawing(drawingFile(fromBoard(board.data)));
  return [compileBench(board.data).circuit, compileDrawing(drawing.data)];
}

for (const [size, names] of layouts) {
  test(size + " segments and DP scan individually on both polarities in both views and the CLI", () => {
    const bench = scan(size, names);
    const [board, drawing] = bothViews(bench);
    const active = names.flatMap((name, i) => name === "COM" || name === "NC" ? [] : [[i + 1, letter(name)]]);
    const all = active.map(([, bar]) => bar).sort().join("");
    assert.equal(all.length, size + 1);
    for (const part of board.parts.filter(p => p.kind === "ic")) {
      const pins = packagePins(part);
      assert.deepEqual(pins.map(p => p.name), names);
      assert.deepEqual(pins.filter(p => p.role === "segment").map(p => p.number), active.map(([pin]) => pin));
      for (let turn = 0; turn < 4; turn++) {
        const ends = pins.map(p => JSON.stringify(pinOffset(part, p.number, turn)));
        assert.equal(new Set(ends).size, names.length, "each schematic terminal must be independently reachable");
      }
    }
    for (const circuit of [board, drawing]) {
      const report = inspect(circuit);
      assert.deepEqual(report.diagnostics, []);
      for (const id of types) {
        assert.equal(report.logic.displays[id].lit, all);
        for (const [pin] of active) {
          const expected = (id === "CC" ? 3 : -3) / 330;
          assert.ok(Math.abs(report.measurements.amps["R" + id + pin] - expected) < 1e-12);
        }
      }
    }
    for (const trace of [logicTrace(board, 510), logicTrace(drawing, 510), cli(boardFile(bench), 510)]) {
      assert.deepEqual(trace.diagnostics, []);
      const at = time => trace.frames.findLast(f => f.time <= time);
      for (const id of types) {
        assert.equal(at(0).displays[id].lit, all);
        assert.equal(at(5).displays[id].lit, "");
        for (const [pin, bar] of active) {
          const frame = at(period(pin));
          assert.equal(frame.displays[id].lit, bar, id + "." + pin);
          assert.equal(frame.pins[id + "." + pin], id === "CC" ? "1" : "0");
          for (const n of [3, 8]) assert.equal(frame.pins[id + "." + n], id === "CC" ? "0" : "1");
          assert.equal(at(period(pin) + 5).displays[id].lit, "");
        }
      }
    }
  });

  test(size + " segments reject a reversed common and report excessive current on an added bar", () => {
    const bench = scan(size, names);
    bench.jumpers.find(w => w.id === "CommonCA").to = "B1.top-29";
    bench.parts.find(p => p.part.id === "RCC11").part.ohms = 220;
    for (const circuit of bothViews(bench)) {
      const { diagnostics, logic } = inspect(circuit);
      assert.equal(logic.displays.CA.lit, "");
      assert.ok(logic.displays.CC.lit.includes("h"));
      assert.ok(diagnostics.some(d => d.part === "CA" && d.code === "MissingPower"));
      assert.ok(diagnostics.some(d => d.pin === "CC.11" && d.code === "Overcurrent"));
    }
  });

  test(size + " segments recognize 8 with a point only when every required stroke is complete", () => {
    const bench = scan(size, names);
    const eight = { 9: "abcdefgp", 14: "abcdefgjp", 16: "abcdefgjopq" }[size];
    for (const item of bench.parts) {
      if (!item.part.pulse) continue;
      const { id, kind } = item.part;
      const lit = eight.includes(letter(names[Number(id.slice(3)) - 1]));
      item.part = { id, kind, volts: lit === id.startsWith("VCC") ? 5 : 0 };
    }
    for (const circuit of bothViews(bench)) {
      const { displays } = logicTrace(circuit, 0).frames[0];
      for (const id of types) {
        assert.equal(displays[id].lit, eight);
        assert.equal(displays[id].digit, 8);
      }
    }
    // An extra center line (9) or a missing half of a required bar
    // (14 and 16) must not silently disappear during digit recognition.
    const pin = names.indexOf(size === 9 ? "h" : size === 14 ? "j" : "q") + 1;
    const source = bench.parts.find(p => p.part.id === "VCC" + pin);
    source.part.volts = 5 - source.part.volts;
    for (const circuit of bothViews(bench)) {
      const { displays } = logicTrace(circuit, 0).frames[0];
      assert.equal(displays.CC.digit, null);
      assert.equal(displays.CA.digit, 8);
    }
  });
}

test("the saved letters example spells TRY on the physical and converted displays", () => {
  const board = readBoard(JSON.parse(readFileSync("examples/letters-board.breaded.json", "utf8")));
  const drawing = drawingFile(fromBoard(board.data));
  const order = d => d.symbols.filter(s => s.part.kind === "ic").sort((a, b) => a.at.x - b.at.x)
    .map(s => s.part.id).join("");
  assert.equal(order(drawing.data), "TRY");
  assert.equal(order(fromBoard({ ...board.data, parts: board.data.parts.toReversed() })), "TRY");
  const mirrored = { ...board.data, boards: board.data.boards.map(b => ({ ...b, turn: 2 })) };
  assert.equal(order(fromBoard(mirrored)), "YRT");
  for (const trace of [...bothViews(board.data).map(c => logicTrace(c, 20)), cli(board, 20), cli(drawing, 20)]) {
    assert.deepEqual(trace.diagnostics, []);
    const { displays } = trace.frames.at(-1);
    for (const [id, lit] of Object.entries({ T: "ahi", R: "abefgjn", Y: "ikl" })) {
      assert.equal(displays[id].lit, lit);
      assert.equal(displays[id].digit, null);
    }
  }
});

test("a contested bar stays dark regardless of which supply was placed first", () => {
  const parts = [
    { kind: "source", id: "High", volts: 5 }, { kind: "source", id: "Low", volts: 0 },
    { kind: "resistor", id: "R", ohms: 330 }, { kind: "ic", id: "D", chip: "SEG16-CC" },
  ];
  const connections = { "High.a": "bus", "Low.a": "bus", "High.b": "gnd", "Low.b": "gnd",
    "D.3": "gnd", "D.19": "stroke", "R.a": "bus", "R.b": "stroke" };
  for (const order of [parts, parts.toReversed()]) {
    const trace = logicTrace({ parts: order, connections, selection: null }, 10);
    assert.ok(trace.diagnostics.some(d => d.code === "Contention"));
    assert.equal(trace.frames.at(-1).pins["D.19"], "X");
    assert.equal(trace.frames.at(-1).displays.D.lit, "");
  }
});
