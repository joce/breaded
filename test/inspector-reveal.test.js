import assert from "node:assert/strict";
import test from "node:test";
import { Action as A, start, updateSketch } from "../dist/sketch.js";
import { symbolExtent } from "../dist/packages.js";

const supply = { part: { id: "V1", kind: "source", volts: 5 }, at: { x: 200, y: 400 }, turn: 0 };
const load = { part: { id: "load-B", kind: "resistor", ohms: 330 }, at: { x: 16200, y: 3200 }, turn: 1 };
const drawing = { symbols: [supply, load], wires: [], junctions: [] };
const screen = (m, { at }) => ({
  x: m.offset.x + m.zoom * at.x,
  y: m.offset.y + m.zoom * at.y,
});

test("revealing a named part centers it below the toolbar at readable scale without editing", () => {
  const size = { x: 880, y: 480 }, top = 173;
  // Leave both Undo and Redo available before navigating.
  const fit = [A.Load({ drawing }), A.Clear(), A.Undo(), A.Fit({ size, top })].reduce(updateSketch, start());
  assert.ok(fit.zoom < 0.25);
  const m = updateSketch(fit, A.Reveal({ id: load.part.id, size, top }));
  assert.equal(m.selected, load.part.id);
  assert.ok(m.zoom >= 1);
  const point = screen(m, load);
  assert.ok(Math.abs(point.x - size.x / 2) < 1);
  assert.ok(Math.abs(point.y - (top + size.y / 2)) < 1);
  assert.equal(m.drawing, fit.drawing);
  assert.deepEqual(m.past, fit.past);
  assert.deepEqual(m.future, fit.future);
  assert.equal(m.saved, fit.saved);
});

test("a tall EEPROM and its title stay clear of the toolbar", () => {
  const chip = { ...load, turn: 0, part: { id: "Program", kind: "ic", chip: "EEPROM256" } };
  const size = { x: 964, y: 460 }, top = 195;
  const m = updateSketch(start({ ...drawing, symbols: [chip] }), A.Reveal({ id: "Program", size, top }));
  const { y } = screen(m, chip);
  assert.ok(m.zoom >= 0.75);
  assert.ok(y - (symbolExtent(chip.part) + 40) * m.zoom > top);
  assert.ok(y + symbolExtent(chip.part) * m.zoom < top + size.y);
});

test("clicking a part on the canvas selects it without changing pan or zoom", () => {
  const view = [A.Pan({ delta: { x: 80, y: 20 } }), A.Zoom({ center: { x: 440, y: 413 }, delta: -0.25 })]
    .reduce(updateSketch, start(drawing));
  const point = screen(view, supply);
  const m = [A.Down({ target: supply.part.id, index: 0, point }), A.Up({ point })].reduce(updateSketch, view);
  assert.equal(m.selected, supply.part.id);
  assert.equal(m.zoom, view.zoom);
  assert.deepEqual(m.offset, view.offset);
  assert.equal(m.drawing, view.drawing);
});
