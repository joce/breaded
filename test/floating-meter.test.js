import assert from "node:assert/strict";
import test from "node:test";
import { inspect } from "../dist/circuit.js";
import { buildLesson, holeNets } from "../dist/first-light.js";
import { defaults } from "../dist/lesson.js";
import { measure } from "../dist/measure.js";

const openLoop = (ohms = 330) => buildLesson({ ...defaults, closed: false, ohms });

for (const ohms of [330, 220]) {
  test(`with S1 open, the ${ohms} Ω resistor has zero drop and power but no supply reference`, () => {
    const circuit = openLoop(ohms);
    const report = inspect(circuit);
    const read = (red, black) => measure(circuit, report, red, black, "R1");
    for (const pin of ["R1.a", "R1.b"]) {
      assert.ok(report.diagnostics.some(d => d.code === "Floating" && d.net === circuit.connections[pin]));
      assert.equal(read(pin, "V1.b").volts, null);
      assert.equal(read("V1.a", pin).volts, null);
    }
    for (const [red, black] of [["R1.a", "R1.b"], ["R1.b", "R1.a"]]) {
      assert.deepEqual(read(red, black), { red, black, branch: "R1", volts: 0, amps: 0, watts: 0 });
    }
    assert.equal(read("V1.a", "V1.b").watts, 0);
  });
}

test("a floating pin, its strip and the opposite resistor lead agree independently of branch selection", () => {
  const circuit = openLoop();
  const report = inspect(circuit);
  const read = (red, black) => measure(circuit, report, red, black, "S1", holeNets(false));
  assert.equal(read("R1.a", "R1.a").volts, 0);
  assert.equal(read("R1.a", "B1.b9").volts, 0);
  assert.equal(read("B1.b9", "B1.b17").volts, 0);
  assert.equal(read("D1.a", "S1.b").volts, 0);
  assert.equal(read("B1.b9", "B1.b17").watts, null);
});

test("zero current does not determine the drop across an open device or between separate floating islands", () => {
  const circuit = openLoop();
  circuit.parts.push({ kind: "resistor", id: "R2", ohms: 330 });
  Object.assign(circuit.connections, { "R2.a": "x", "R2.b": "y" });
  const report = inspect(circuit);
  for (const branch of ["S1", "D1"]) {
    const red = branch + ".a", black = branch + ".b";
    assert.deepEqual(measure(circuit, report, red, black, branch),
      { red, black, branch, volts: null, amps: 0, watts: null });
  }
  assert.equal(measure(circuit, report, "R1.b", "R2.a", "R1").volts, null);
  assert.equal(measure(circuit, report, "missing", "missing", "R1").volts, null);
});

test("a failed solve cannot yield a zero reading even on the same pin or strip", () => {
  const circuit = openLoop();
  circuit.connections["V1.a"] = circuit.connections["V1.b"];
  const report = inspect(circuit);
  assert.ok(report.diagnostics.some(d => d.code === "SolverError"));
  for (const black of ["R1.a", "S1.b", "R1.b"]) {
    assert.deepEqual(measure(circuit, report, "R1.a", black, "R1"),
      { red: "R1.a", black, branch: "R1", volts: null, amps: null, watts: null });
  }
});
