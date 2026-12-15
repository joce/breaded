import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inspect } from "../dist/circuit.js";
import { buildLesson, holeNets } from "../dist/first-light.js";
import { defaults } from "../dist/lesson.js";
import { measure } from "../dist/measure.js";

function near(actual, expected) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-9,
    `expected ${expected}, got ${actual}`);
}

function check(meter, volts, amps, watts) {
  for (const [key, expected] of Object.entries({ volts, amps, watts })) {
    if (expected === null) assert.equal(meter[key], null, key);
    else near(meter[key], expected);
  }
}

function run(input, red, black, branch) {
  const result = JSON.parse(execFileSync(process.execPath,
    ["dist/cli.js", "--measure", red, black, branch, "-"], { input, encoding: "utf8" }));
  assert.deepEqual(result.report.diagnostics, []);
  return result;
}

function across({ circuit, report }, id) {
  return measure(circuit, report, id + ".a", id + ".b", id);
}

test("LED schematic CLI reads the 2 V drop and balances the loop", () => {
  const input = readFileSync("examples/led.breaded.json", "utf8");
  const result = run(input, "D1.a", "D1.b", "D1");
  const source = across(result, "V1");
  const button = across(result, "S1");
  const resistor = across(result, "R1");
  const led = result.meter;
  const current = (5 - 2) / 330;
  check(source, 5, -current, -5 * current);
  check(button, 0, current, 0);
  check(resistor, 3, current, 3 * current);
  check(led, 2, current, 2 * current);
  near(source.amps + button.amps, 0);
  near(button.amps - resistor.amps, 0);
  near(resistor.amps - led.amps, 0);
  near(source.watts + button.watts + resistor.watts + led.watts, 0);
});

test("divider schematic CLI reads the 4 V midpoint and accounts for all 12 mW", () => {
  const input = readFileSync("examples/divider.breaded.json", "utf8");
  const result = run(input, "R2.a", "R2.b", "R2");
  const source = across(result, "V1");
  const upper = across(result, "R1");
  const lower = result.meter;
  const current = 6 / (1000 + 2000);
  check(source, 6, -current, -0.012);
  check(upper, 2, current, 0.004);
  check(lower, 4, current, 0.008);
  near(source.amps + upper.amps, 0);
  near(upper.amps - lower.amps, 0);
  near(source.watts + upper.watts + lower.watts, 0);
});

test("board CLI probes unused holes while a reversed resistor still absorbs power", () => {
  const input = JSON.stringify({
    kind: "board", version: 1, requires: [],
    data: {
      boards: [{ id: "B1", at: { x: 400, y: 300 }, turn: 0, split: false }],
      parts: [
        { part: { id: "V1", kind: "source", volts: 5 }, a: "B1.c9", b: "B1.c17" },
        { part: { id: "R1", kind: "resistor", ohms: 1000 }, a: "B1.e17", b: "B1.e9" },
      ],
      jumpers: [],
    },
  });
  check(run(input, "B1.b9", "B1.b17", "R1").meter, 5, -0.005, 0.025);
  check(run(JSON.stringify(JSON.parse(input).data), "B1.b9", "B1.b17", "R1").meter, 5, -0.005, 0.025);
});

test("probe order and placement change only the voltage, including on the same net", () => {
  const circuit = buildLesson(defaults);
  const report = inspect(circuit);
  const current = 3 / 330;
  const read = (red, black) => measure(circuit, report, red, black, "D1", holeNets(false));
  check(read("B1.b9", "R1.b"), 3, current, 2 * current);
  check(read("R1.b", "B1.b9"), -3, current, 2 * current);
  check(read("R1.b", "D1.a"), 0, current, 2 * current);
  check(read("B1.j1", "D1.b"), null, current, 2 * current);
  check(read("V1.a", "missing.b"), null, current, 2 * current);
  check(measure(circuit, report, "V1.a", "V1.b", "missing"), 5, null, null);
});

test("opening S1 leaves the load floating with zero current and no defined power", () => {
  const circuit = buildLesson({ ...defaults, closed: false });
  const report = inspect(circuit);
  assert.ok(report.diagnostics.some(d => d.code === "Floating"));
  check(measure(circuit, report, "S1.a", "S1.b", "S1"), null, 0, null);
  check(measure(circuit, report, "V1.a", "V1.b", "D1"), 5, 0, null);
  check(measure(circuit, report, "R1.a", "V1.b", "V1"), null, 0, 0);
});

test("disconnecting a pin or shorting the source invalidates all readings", () => {
  const circuit = buildLesson(defaults);
  const connections = { ...circuit.connections };
  delete connections["R1.a"];
  const missing = { ...circuit, connections };
  const short = { ...circuit, connections: { ...circuit.connections, "V1.a": circuit.connections["V1.b"] } };
  for (const [broken, code] of [[missing, "MissingPin"], [short, "SolverError"]]) {
    const report = inspect(broken);
    assert.ok(report.diagnostics.some(d => d.code === code));
    check(measure(broken, report, "V1.a", "V1.b", "R1"), null, null, null);
  }
});
