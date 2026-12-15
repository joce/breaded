import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { analyzeBench } from "../dist/bench.js";
import { inspect } from "../dist/circuit.js";
import { fromBoard } from "../dist/convert.js";
import { logicTrace } from "../dist/digital.js";
import { compileDrawing } from "../dist/drawing.js";
import { measure } from "../dist/measure.js";
import { readBoard, readDrawing } from "../dist/portable.js";
import { capacitorVoltage, timerEdges } from "../dist/timer.js";

const example = suffix => readFileSync("examples/timer" + suffix + ".breaded.json", "utf8");
const bench = readBoard(JSON.parse(example("-board"))).data;
const schematic = compileDrawing(readDrawing(JSON.parse(example(""))).data);
const circuits = [schematic, analyzeBench(bench).circuit, compileDrawing(fromBoard(bench))];
const manual = { target: "U1", presses: [1_000_000], bounce: true, debounce: true };

test("timer, inverter, initial voltages and charging currents agree on board, drawing and converted copy", () => {
  for (const c of circuits) {
    assert.deepEqual(logicTrace(c, 200_000_000), logicTrace(schematic, 200_000_000));
    const report = inspect(c);
    assert.deepEqual(report.diagnostics, []);
    for (const [num, expected] of [[1, 0], [2, 0], [3, 3.4], [4, 5], [5, 10 / 3], [6, 0], [7, 3.4375], [8, 5]]) {
      const { volts, amps } = measure(c, report, "U1." + num, "U1.1", "C1");
      assert.notEqual(volts, null);
      assert.ok(Math.abs(volts - expected) < 1e-12, "pin " + num);
      assert.ok(Math.abs(amps - 5 / 32_000) < 1e-12);
    }
  }
});

test("CLI manual and bouncy presses use the same timestamps and downstream edges as the analyzer", () => {
  for (const [suffix, contact] of [["", "clean"], ["-board", "bounce"], ["-board", "debounce"]]) {
    const result = execFileSync(process.execPath, ["dist/cli.js", "--step", "U1", "1", contact, "-"],
      { input: example(suffix), encoding: "utf8" });
    assert.deepEqual(JSON.parse(result), logicTrace(schematic, 20_000_000,
      { ...manual, bounce: contact !== "clean", debounce: contact === "debounce" }));
  }
});

test("the timing formula is only applied to the matching network", () => {
  const { parts, connections } = schematic;
  const wire = changes => ({ ...schematic, connections: { ...connections, ...changes } });
  for (const changes of [
    { "U1.7": connections["U1.2"] }, { "U1.5": connections["V1.a"] },
    { "U2.1": connections["U1.7"] }, { "U1.3": connections["U1.6"] },
  ]) {
    const c = wire(changes);
    assert.throws(() => logicTrace(c, 50_000_000), /U1|U2/);
    assert.equal(inspect(c).measurements, null);
  }
  const extra = { ...wire({ "R3.a": connections["U1.2"], "R3.b": connections["U1.1"] }),
    parts: [...parts, { id: "R3", kind: "resistor", ohms: 1000 }] };
  assert.throws(() => logicTrace(extra, 10), /extra loads/);
  assert.throws(() => logicTrace(schematic, 10, { ...manual, target: "U2" }), /NE555/);
  const loaded = { ...wire({ "C2.a": connections["U1.3"], "C2.b": connections["U1.1"] }),
    parts: [...parts, { id: "C2", kind: "capacitor", farads: 1e-5, initial: 0 }] };
  assert.throws(() => logicTrace(loaded, 10), /C2/);
  const idle = { kind: "ic", id: "U3", chip: "NE555" };
  assert.throws(() => logicTrace({ ...loaded, parts: [...loaded.parts, idle] }, 10), /C2/);
  const split = { ...bench, jumpers: bench.jumpers.filter(w => w.id !== "W12") };
  const report = analyzeBench(split).report;
  assert.equal(report.measurements, null);
  assert.ok(report.diagnostics.some(d => d.code === "MissingPower" && d.pin === "U1.1"));
  const noSource = inspect({ ...schematic, parts: parts.filter(p => p.id !== "V1") });
  assert.ok(noSource.diagnostics.some(d => d.code === "MissingPower"));
});

test("discharge, reversed capacitor, bounds and resistor deviation are deterministic", () => {
  const changed = { ...schematic, parts: schematic.parts.map(p => p.id === "R1" ? { ...p, deviation: -0.2 } :
    p.id === "C1" ? { ...p, initial: -4 } : p), connections: { ...schematic.connections,
    "C1.a": schematic.connections["C1.b"], "C1.b": schematic.connections["C1.a"] } };
  const { timers: [timer], frames } = logicTrace(changed, 100_000_000);
  assert.equal(timer.ra, 8000);
  assert.equal(frames[0].pins["U1.3"], "0");
  assert.equal(capacitorVoltage(timer, 0), 4);
  assert.ok(Math.abs(capacitorVoltage(timer, 22_000_000) - (5 - 10 / 3 * Math.exp(-(22 - 22 * Math.log(2.4)) / 30))) < 1e-10);
  assert.ok(Math.abs(capacitorVoltage({ ...timer, reset: true }, 22_000_000) - 4 / Math.E) < 1e-12);
  assert.equal(measure(changed, inspect(changed), "U1.7", "U1.1", "C1").volts, 0);
  assert.throws(() => timerEdges({ ...timer, farads: 1e-14 }, 1000), /100 kHz/);
  assert.throws(() => timerEdges(timer, Number.MAX_SAFE_INTEGER), /Too many/);
  assert.throws(() => timerEdges(timer, 20_000_000, { ...manual, presses: [1, 2] }), /20 ms/);
});
