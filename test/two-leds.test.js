import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { advice } from "../dist/advice.js";
import { analyzeBench } from "../dist/bench.js";
import { inspect } from "../dist/circuit.js";
import { fromBoard } from "../dist/convert.js";
import { solve } from "../dist/dc.js";
import { compileDrawing, nets } from "../dist/drawing.js";
import { readBoard, readDrawing } from "../dist/portable.js";
import { wireReadings } from "../dist/wire-readings.js";

const input = suffix => readFileSync("examples/two-leds" + suffix + ".breaded.json", "utf8");
const near = (value, expected) => assert.ok(Number.isFinite(value) && Math.abs(value - expected) < 1e-12,
  "expected " + expected + ", got " + value);

test("switching either indicator affects only its branch in both editors and a schematic copy", () => {
  const board = readBoard(JSON.parse(input("-board"))).data;
  const drawing = readDrawing(JSON.parse(input(""))).data;
  for (const left of [false, true]) for (const right of [false, true]) {
    for (const { part } of [...board.parts, ...drawing.symbols]) {
      if (part.kind === "switch") part.closed = part.id === "S1" ? left : right;
    }
    const i1 = left ? 3 / 330 : 0, i2 = right ? 3 / 660 : 0;
    const bench = analyzeBench(board);
    for (const circuit of [bench.circuit, compileDrawing(drawing), compileDrawing(fromBoard(board))]) {
      const report = inspect(circuit);
      const { amps } = report.measurements;
      near(amps.D1, i1);
      near(amps.D2, i2);
      near(amps.V1, -(i1 + i2));
      if (left && right) assert.deepEqual(advice(circuit, report), []);
    }
    const wires = wireReadings(drawing, inspect(compileDrawing(drawing)), nets(drawing));
    near(wires[0].amps, i1 + i2);
    near(wires[1].amps, i1);
    near(wires[5].amps, i2);
  }
});

test("passive packages keep LED advice and identify both branches of a conflict", () => {
  const drawing = readDrawing(JSON.parse(readFileSync("examples/packaged-filter.breaded.json", "utf8"))).data;
  const circuit = compileDrawing(drawing);
  circuit.parts[0] = { id: "V1", kind: "source", volts: 5 };
  const output = circuit.connections["U1.4"] = "out";
  const ground = circuit.connections["V1.b"];
  for (const id of ["D1", "D2"]) {
    circuit.parts.push({ id, kind: "led", drop: 2 });
    circuit.connections[id + ".a"] = output;
    circuit.connections[id + ".b"] = ground;
  }
  const ambiguous = inspect(circuit);
  assert.equal(ambiguous.diagnostics[0].ledConflict.reason, "ambiguous");
  assert.deepEqual(advice(circuit, ambiguous)[0].parts.toSorted(), ["D1", "D2"]);
  Object.assign(circuit.connections, { "D2.a": ground, "D2.b": output });
  assert.ok(advice(circuit, inspect(circuit)).some(n => n.title === "D2 is reversed"));
  circuit.connections["D1.a"] = circuit.connections["V1.a"];
  const conflict = inspect(circuit);
  assert.equal(conflict.diagnostics[0].ledConflict.reason, "overdriven");
  assert.deepEqual(advice(circuit, conflict)[0].parts, ["D1"]);
});

test("reversing the supply swaps which of two opposing LEDs lights", () => {
  for (const volts of [5, -5]) {
    const { amps } = solve([
      { kind: "source", id: "V", volts, a: "p", b: "g" },
      { kind: "resistor", id: "R", ohms: 300, a: "p", b: "x" },
      { kind: "led", id: "D1", drop: 2, a: "x", b: "g" },
      { kind: "led", id: "D2", drop: 2, a: "g", b: "x" },
    ]);
    near(amps.D1, volts > 0 ? 0.01 : 0);
    near(amps.D2, volts < 0 ? 0.01 : 0);
  }
});

test("a divider at exactly the LED threshold cannot create current through a short resistor", () => {
  for (const volts of [5, 5.001]) {
    const parts = [
      { kind: "led", id: "D2", a: "y", b: "0", drop: 2 },
      { kind: "led", id: "D1", a: "y", b: "0", drop: 2 },
      { kind: "resistor", id: "R3", a: "x", b: "y", ohms: 1 },
      { kind: "resistor", id: "R2", a: "x", b: "0", ohms: 1000 },
      { kind: "resistor", id: "R1", a: "p", b: "x", ohms: 1500 },
      { kind: "source", id: "V", a: "p", b: "0", volts },
    ];
    for (const order of [parts, parts.toReversed()]) {
      if (volts > 5) assert.throws(() => solve(order), /current divides/);
      else {
        const result = solve(order);
        near(result.volts.y, 2);
        assert.equal(result.amps.D1, 0);
        assert.equal(result.amps.D2, 0);
      }
    }
  }
});

test("an exact threshold stays dark across a long string in either part order", () => {
  const string = Array.from({ length: 126 }, (_, i) => ({
    kind: "led", id: "D" + i, a: "n" + i, b: "n" + (i + 1), drop: 0.1,
  }));
  for (const leds of [string, string.toReversed()]) for (const direct of [false, true]) {
    const supply = { id: "V", kind: "source", volts: 12.6, a: direct ? "n0" : "p", b: "n126" };
    const limit = { id: "R", kind: "resistor", ohms: 1000, a: "p", b: "n0" };
    const result = solve([supply, ...(direct ? [] : [limit]), ...leds]);
    assert.ok(leds.every(p => result.amps[p.id] === 0));
    assert.equal(result.volts.n63, undefined);
  }
});

test("the two saved projects give the same CLI current, voltage and power for D2", () => {
  for (const suffix of ["", "-board"]) {
    const { meter } = JSON.parse(execFileSync(process.execPath, ["dist/cli.js", "--measure", "D2.a", "D2.b", "D2", "-"],
      { input: input(suffix), encoding: "utf8" }));
    near(meter.amps, 3 / 660);
    near(meter.volts, 2);
    near(meter.watts, 6 / 660);
  }
});
