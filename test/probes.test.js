import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Act, initialBench, updateBench } from "../dist/workbench.js";
import { Action, start, updateSketch } from "../dist/sketch.js";
import { compileDrawing, nets } from "../dist/drawing.js";
import { inspect } from "../dist/circuit.js";
import { defaultMeter, measure } from "../dist/measure.js";

const drawing = JSON.parse(readFileSync("examples/divider.breaded.json", "utf8")).data;
const circuit = compileDrawing(drawing);
const meter = defaultMeter(circuit, "R2");

test("placing two leads on the drawing never creates a wire or an undo entry", () => {
  let model = updateSketch(start(drawing), Action.Endpoint({ id: "V1.a" }));
  model = updateSketch(model, Action.Meter({ meter: { ...meter, picking: "red" } }));
  assert.equal(model.pending, null);
  model = updateSketch(model, Action.Down({ target: "W2", point: { x: 480, y: 380 }, index: 0 }));
  model = updateSketch(model, Action.Meter({ meter: { ...model.meter, picking: "black" } }));
  model = updateSketch(model, Action.Endpoint({ id: "R2.b" }));
  assert.deepEqual(model.meter, { ...meter, red: "W2", black: "R2.b" });
  const { red, black, branch } = model.meter;
  const reading = measure(circuit, inspect(circuit), red, black, branch, nets(drawing));
  assert.ok(Math.abs(reading.volts - 4) < 1e-9);
  assert.equal(model.pending, null);
  assert.equal(model.drawing, drawing);
  assert.equal(model.past.length, 0);
  model = updateSketch(model, Action.Locate({ id: "R1" }));
  assert.equal(model.selected, "R1");
  assert.equal(model.meter.branch, "R2");
});

test("a probe cancels placement, can reach an occupied hole and disarms on Escape", () => {
  const bench = {
    boards: [{ id: "B1", at: { x: 0, y: 0 }, turn: 0, split: false }],
    parts: [{ part: { id: "V1", kind: "source", volts: 6 }, a: "B1.a1", b: "B1.a2" }],
    jumpers: [],
  };
  let model = updateBench(initialBench(bench), Act.Tool({ tool: "jumper" }));
  model = updateBench(model, Act.Hole({ address: "B1.a7" }));
  model = updateBench(model, Act.Meter({ meter: { ...meter, branch: "V1", picking: "black" } }));
  assert.equal(model.first, "");
  model = updateBench(model, Act.Hole({ address: "B1.a2" }));
  assert.equal(model.meter.black, "B1.a2");
  assert.equal(model.meter.picking, "");
  model = updateBench(model, Act.Meter({ meter: { ...model.meter, picking: "red" } }));
  model = updateBench(model, Act.Cancel());
  model = updateBench(model, Act.Hole({ address: "B1.a7" }));
  assert.equal(model.meter.red, "V1.a");
  assert.equal(model.contact, "B1.a7");
  assert.equal(model.bench, bench);
  assert.equal(model.past.length, 0);
});
