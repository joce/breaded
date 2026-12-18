import assert from "node:assert/strict";
import test from "node:test";
import { Action as A, grid, start, updateSketch } from "../dist/sketch.js";

const size = { x: 964, y: 460 }, top = 195;
const center = { x: size.x / 2, y: top + size.y / 2 };
const zoom = (m, delta) => updateSketch(m, A.Zoom({ center, delta }));

function fitWideDrawing() {
  const drawing = {
    symbols: [
      { part: { id: "V1", kind: "source", volts: 5 }, at: { x: 200, y: 400 }, turn: 0 },
      { part: { id: "R1", kind: "resistor", ohms: 330 }, at: { x: 20200, y: 2400 }, turn: 0 },
    ],
    wires: [], junctions: [],
  };
  const fit = updateSketch(start(drawing), A.Fit({ size, top }));
  assert.ok(fit.zoom > 0 && fit.zoom < 0.25);
  return fit;
}

test("repeated Zoom out never enlarges a schematic fitted below 25%", () => {
  let m = fitWideDrawing();
  const anchor = grid(m, center);
  for (let i = 0; i < 8; i++) {
    const next = zoom(m, -0.25);
    assert.ok(next.zoom > 0 && next.zoom <= m.zoom, `Zoom out went from ${m.zoom} to ${next.zoom}`);
    assert.equal(next.zoom, m.zoom);
    assert.deepEqual(grid(next, center), anchor);
    m = next;
  }
});

test("Zoom in and Zoom out still work from a small fitted scale", () => {
  const fit = fitWideDrawing();
  const closer = zoom(fit, 0.25);
  assert.ok(closer.zoom > fit.zoom);
  assert.deepEqual(grid(closer, center), grid(fit, center));
  const back = zoom(closer, -0.25);
  assert.ok(back.zoom > 0 && back.zoom < closer.zoom);
  assert.ok(back.zoom <= fit.zoom + 1e-10, "both components should fit again");
  assert.deepEqual(grid(back, center), grid(fit, center));
});
