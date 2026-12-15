import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { analyzeBench } from "../dist/bench.js";
import { inspect } from "../dist/circuit.js";
import { fromBoard } from "../dist/convert.js";
import { logicTrace } from "../dist/digital.js";
import { compileDrawing } from "../dist/drawing.js";
import { Analyzer } from "../dist/logic-panel.js";
import { readBoard, readDrawing } from "../dist/portable.js";
import { initialBench, updateBench } from "../dist/workbench.js";

const board = readFileSync("examples/count-board.breaded.json", "utf8");
const bench = readBoard(JSON.parse(board)).data;
const drawing = readDrawing(JSON.parse(readFileSync("examples/count.breaded.json", "utf8"))).data;
const circuits = [analyzeBench(bench).circuit, compileDrawing(drawing), compileDrawing(fromBoard(bench))];
const steps = { target: "U1", presses: Array.from({ length: 10 }, (_, i) => i * 20_000_000 + 1_000_000),
  bounce: true, debounce: true };

test("the board, drawing, copy and CLI count identical manual pulses, including the wrap", () => {
  const trace = JSON.parse(execFileSync(process.execPath, ["dist/cli.js", "--step", "U1", "10", "debounce", "-"], { input: board }));
  assert.deepEqual(trace.diagnostics, []);
  for (const c of circuits) {
    assert.deepEqual(logicTrace(c, 200_000_000, steps), trace);
    const report = inspect(c);
    assert.deepEqual(report.diagnostics, []);
    assert.equal(report.logic.displays.U4.digit, 0);
    assert.ok(Math.abs(-report.measurements.amps.V1 - 6 * 3 / 330 - 5 / 32000) < 1e-12);
    const held = { ...c, parts: c.parts.map(p => p.id === "S1" ? { ...p, closed: true } : p) };
    assert.equal(logicTrace(held, 30_000_000, steps).frames.at(-1).displays.U4.digit, 0);
  }
  const digits = trace.frames.map(f => f.displays.U4.digit).filter((v, i, a) => i && v !== a[i - 1]);
  assert.deepEqual(digits, [0,1,2,3,4,5,6,7,8,9,0]);
  assert.equal(trace.frames.at(-1).pins["U2.4"], "1");
});

test("the analyzer shows the completed step after release bounce, and every settled decimal digit", () =>
  Effect.runPromise(Effect.gen(function* () {
    const ui = yield* HtmlPlay.make(Analyzer, { circuit: circuits[0] });
    yield* ui.click("Open logic analyzer");
    yield* ui.click("Next digit");
    assert.match(ui.root.text(), /U4 · 0/);
    yield* ui.click("Manual");
    yield* ui.click("Switch bounce");
    yield* ui.click("Send pulse");
    assert.match(ui.root.text(), /U4 · 5/);
    yield* ui.click(HtmlLocator.role("button", { name: "Debounce" }));
    assert.match(ui.root.text(), /U4 · 1/);
    for (let i = 2; i <= 10; i++) {
      yield* ui.click("Send pulse");
      assert.ok(ui.root.text().includes("U4 · " + i % 10));
    }
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))));

test("loading the counting board is undoable, including original chip placements", () => {
  const previous = updateBench(initialBench(), { _tag: "AddBoard" });
  const next = updateBench(previous, { _tag: "Load", bench });
  assert.deepEqual(next.bench, bench);
  const undone = updateBench(next, { _tag: "Undo" });
  assert.deepEqual(undone.bench, previous.bench);
  assert.deepEqual(updateBench(undone, { _tag: "Redo" }).bench, bench);
});

test("segment warnings follow the actual decoder rail across its supported range", () => {
  for (const [volts, ohms, warning] of [[4.75, 285, false], [5.25, 310, true]]) {
    const c = circuits[1];
    const parts = c.parts.map(p => p.id === "V1" ? { ...p, volts } : p.id === "R3" ? { ...p, ohms } : p);
    const trace = logicTrace({ ...c, parts }, 100);
    assert.equal(trace.diagnostics.some(d => d.part === "R3" && d.code === "Overcurrent"), warning);
  }
});

test("fixed drop, direct source and pulse measurements are consistent even within one TTL band", () => {
  const bar = (volts, anode = false, pulse) => ({
    selection: null,
    parts: [{ kind: "ic", id: "D", chip: anode ? "SEG7-CA" : "SEG7-CC" },
      { kind: "source", id: "V", volts: 5 }, { kind: "source", id: "S", volts, pulse },
      { kind: "resistor", id: "R", ohms: 330 }],
    connections: { "V.a": "vcc", "V.b": "ref", "D.3": anode ? "vcc" : "ref",
      "D.7": "a", "R.b": "a", "R.a": "driver", "S.a": "driver", "S.b": "ref" },
  });
  assert.equal(inspect(bar(2)).logic.displays.D.lit, "");
  assert.equal(inspect(bar(2.1, true)).logic.displays.D.lit, "a");
  assert.ok(inspect(bar(12)).diagnostics.some(d => d.code === "Overcurrent" && d.part === "R"));
  const trace = logicTrace(bar(2, false, { low: 3, period: 1e-7, duty: 0.5 }), 110);
  assert.deepEqual(trace.frames.map(f => [f.time, f.displays.D.lit]), [[0, ""], [50, "a"], [100, ""]]);
  const floating = inspect({ parts: [bar(5).parts[0]], selection: null, connections: { "D.3": "constructor", "D.8": "toString" } });
  assert.equal(floating.logic.pins["D.3"], "Z");
  const path = bar(5);
  path.parts.push({ kind: "resistor", id: "R2", ohms: 1 });
  path.connections["R.a"] = "mid";
  path.connections["R2.a"] = "driver";
  path.connections["R2.b"] = "mid";
  assert.ok(inspect(path).diagnostics.some(d => d.code === "Unsupported" && d.pin === "D.7"));
});
