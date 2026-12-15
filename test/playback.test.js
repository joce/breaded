import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileDrawing } from "../dist/drawing.js";
import { readDrawing, readBoard, drawingFile, printFile } from "../dist/portable.js";
import { fromBoard } from "../dist/convert.js";
import { Control as C, idle, playback, switched } from "../dist/playback.js";
import { Action, start, updateSketch } from "../dist/sketch.js";
import { Act, initialBench, updateBench } from "../dist/workbench.js";
import { simulate } from "../dist/transient.js";
import { defaultMeter, idleMeter } from "../dist/measure.js";

const drawing = readDrawing(JSON.parse(readFileSync("examples/rc.breaded.json", "utf8"))).data;
const circuit = compileDrawing(drawing);
const run = (model, ...actions) => actions.reduce((m, action) => playback(circuit, m, action), model);
const frame = ms => C.Frame({ ms });

test("loading an RC example releases the old probes and can be undone", () => {
  const led = readDrawing(JSON.parse(readFileSync("examples/led.breaded.json", "utf8"))).data;
  const meter = { ...defaultMeter(compileDrawing(led), "D1"), picking: "red" };
  const probing = updateSketch(start(led), Action.Meter({ meter }));
  const loaded = updateSketch(probing, Action.Load({ drawing }));
  assert.deepEqual(loaded.meter, idleMeter());
  const selected = updateSketch(loaded, Action.Down({ index: 0, target: "C1", point: { x: 540, y: 320 } }));
  assert.equal(selected.selected, "C1");
  assert.deepEqual(updateSketch(selected, Action.Undo()).drawing, led);
});

test("playback samples match headless simulation across refresh rates and speed changes", () => {
  const expected = simulate(circuit, 0.001, 1000);
  for (const fps of [30, 60, 144]) {
    let m = run(idle, C.Open(), C.Run());
    for (let i = 0; i < fps * 5; i++) m = run(m, frame(1000 / fps));
    assert.equal(m.running, false);
    assert.deepEqual(m.samples, expected);
  }
  const half = run(idle, C.Open(), C.Run(), C.Speed({ speed: 0.5 }), frame(2500));
  assert.equal(half.samples.at(-1).tick, 250);
  const faster = run(half, C.Speed({ speed: 4 }), frame(2500));
  assert.deepEqual(faster.samples, expected);
});

test("pause, cursor, single step, switch, reset and close preserve the original drawing", () => {
  const paused = run(idle, C.Open(), C.Run(), frame(500), C.Run());
  assert.equal(paused.samples.at(-1).tick, 100);
  assert.equal(run(paused, frame(1000)), paused);
  const point = run(paused, C.Cursor({ name: "a", tick: 1 }), C.Trace({ id: "R1" }));
  assert.equal(point.a, 1);
  assert.equal(point.trace, "R1");
  assert.equal(point.samples, paused.samples);
  const open = run(point, C.Toggle({ id: "S1" }), C.Step());
  assert.equal(open.samples.at(-1).tick, 101);
  assert.ok(Math.abs(open.samples.at(-1).volts.C1 - paused.samples.at(-1).volts.C1) < 1e-12);
  assert.equal(switched(circuit, open).parts.find(p => p.id === "S1").closed, false);
  assert.equal(circuit.parts.find(p => p.id === "S1").closed, true);
  const restart = run(open, C.Reset());
  assert.equal(restart.switches.length, 0);
  assert.deepEqual(restart.samples, paused.samples.slice(0, 1));
  assert.equal(run(open, C.Close(), frame(1000)), idle);
});

test("an incompatible step clears the previous sweep and can be corrected", () => {
  const error = run(idle, C.Open(), C.Step(), C.Timebase({ dt: 0.003 }));
  assert.ok(error.error);
  assert.equal(error.samples.length, 0);
  assert.equal(run(error, C.Run()).running, false);
  const corrected = run(error, C.Timebase({ dt: 0.0005 }), C.Step());
  assert.equal(corrected.error, "");
  assert.equal(corrected.samples.at(-1).time, 0.0005);
});

test("both editors retain capacitor initial conditions and source parameters through undo and file round trips", () => {
  const cap = { kind: "capacitor", id: "C1", farads: 47e-6, initial: -2 };
  const selected = updateSketch(start(drawing), Action.Select({ id: "C1" }));
  const edited = updateSketch(selected, Action.Configure({ part: cap }));
  const file = readDrawing(JSON.parse(printFile(drawingFile(edited.drawing))));
  assert.deepEqual(file.data.symbols.find(s => s.part.id === "C1").part, cap);
  assert.deepEqual(updateSketch(edited, Action.Undo()).drawing, drawing);
  const next = (m, a) => updateBench(m, a);
  const bench = [Act.AddBoard(), Act.Tool({ tool: "capacitor" }), Act.Hole({ address: "B1.a1" }),
    Act.Hole({ address: "B1.a3" }), Act.Configure({ part: cap }), Act.Tool({ tool: "source" }),
    Act.Hole({ address: "B1.e1" }), Act.Hole({ address: "B1.e3" }),
    Act.Configure({ part: circuit.parts.find(p => p.id === "V1") })].reduce(next, initialBench());
  const copy = fromBoard(readBoard(JSON.parse(JSON.stringify(bench.bench))).data);
  assert.deepEqual(copy.symbols.find(s => s.part.id === "C1").part, cap);
  assert.deepEqual(copy.symbols.find(s => s.part.id === "V1").part.pulse, { low: 0, period: 1, duty: 0.5 });
  assert.throws(() => readDrawing({ ...drawing, symbols: [{ at: { x: 0, y: 0 }, turn: 0, part: { ...cap, farads: 0 } }] }));
});
