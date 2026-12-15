import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { inspect } from "../dist/circuit.js";
import { compileDrawing, nets } from "../dist/drawing.js";
import { Action as A, grid, start, updateSketch } from "../dist/sketch.js";

const point = (x, y) => ({ x, y });
const press = (x, y, target = "", index = 0) => A.Down({ point: point(x, y), target, index });
const pin = id => A.Endpoint({ id });
const select = id => A.Select({ id });
const tool = tool => A.Tool({ tool });
const run = (m, ...messages) => messages.reduce(updateSketch, m);
const read = m => inspect(compileDrawing(m.drawing));

function loop() {
  return run(start(),
    tool("source"), press(200, 400), A.Rotate(),
    tool("switch"), press(360, 240),
    tool("resistor"), press(600, 240),
    tool("led"), press(760, 400), A.Rotate(),
    pin("V1.a"), press(200, 240), pin("S1.a"),
    pin("S1.b"), pin("R1.a"),
    pin("R1.b"), press(760, 240), pin("D1.a"),
    pin("D1.b"), press(760, 560), press(200, 560), pin("V1.b"),
  );
}

test("the drawing workflow and headless inspection agree on First light", () => {
  const m = loop();
  assert.equal(m.selected, "W4");
  assert.ok(Math.abs(read(m).measurements.amps.D1 - 3 / 330) < 1e-10);
  const cli = spawnSync(process.execPath, ["dist/cli.js", "--schematic", "-"], {
    input: JSON.stringify(m.drawing), encoding: "utf8",
  });
  assert.equal(cli.status, 0, cli.stderr);
  const result = JSON.parse(cli.stdout);
  assert.deepEqual(result.measurements, read(m).measurements);
  assert.equal(result.nets.W4, result.nets["D1.b"]);
  assert.equal(read(run(m, select("S1"), A.Toggle())).measurements.amps.D1, 0);
  const hot = run(m, select("R1"), A.SetValue({ value: 100 }));
  assert.equal(read(hot).diagnostics[0].code, "Overcurrent");
  assert.equal(run(hot, A.SetValue({ value: 0 })).drawing, hot.drawing);
  const cut = run(hot, select("R1"), A.Delete());
  assert.equal(cut.drawing.wires.length, 2);
  assert.equal(read(cut).measurements, null);
  assert.equal(run(cut, A.Undo(), A.Undo()).drawing, m.drawing);
  assert.equal(run(cut, A.Undo(), A.Redo()).drawing, cut.drawing);
});

test("gestures preserve connections and combine into a single undo step", () => {
  const m = loop();
  const moved = run(m, press(600, 240, "R1"), A.Motion({ point: point(650, 300) }),
    A.Up({ point: point(637, 259) }));
  assert.deepEqual(moved.drawing.symbols[2].at, point(640, 260));
  assert.equal(run(moved, A.Undo()).drawing, m.drawing);
  const bent = run(m, press(760, 560, "W4", -1), A.Up({ point: point(740, 530) }));
  assert.deepEqual(bent.drawing.wires.at(-1).bends[0], point(740, 540));
  assert.deepEqual(read(bent), read(moved));
  const panned = run(m, press(400, 450), A.Up({ point: point(440, 490) }));
  const center = point(240, 440);
  const zoomed = run(panned, A.Zoom({ delta: 0.5, center }));
  assert.deepEqual(grid(zoomed, center), point(200, 400));
  assert.equal(run(zoomed, A.Undo()).drawing.wires.length, 3);
});

test("the junction tool joins crossed wires in one edit while a simple crossing stays insulated", () => {
  const m = run(start(),
    tool("junction"), press(200, 300), tool("junction"), press(600, 300),
    tool("junction"), press(400, 200), tool("junction"), press(400, 400),
    pin("J1"), pin("J2"), pin("J3"), pin("J4"));
  const separate = nets(m.drawing);
  assert.notEqual(separate.J1, separate.J3);
  const nearby = run(m, tool("junction"), press(409, 300, "W1"));
  assert.equal(nearby.drawing.junctions.at(-1).at.x, 409);
  assert.equal(new Set(Object.values(nets(nearby.drawing))).size, 2);
  const joined = run(m, tool("junction"), press(400, 300, "W2"));
  assert.equal(joined.drawing.wires.length, 4);
  assert.equal(new Set(Object.values(nets(joined.drawing))).size, 1);
  assert.equal(run(joined, A.Undo()).drawing, m.drawing);
  const tapped = run(m, pin("J3"), press(240, 300, "W1"));
  assert.equal(tapped.drawing.junctions.length, 5);
  assert.equal(new Set(Object.values(nets(tapped.drawing))).size, 1);
  assert.equal(run(tapped, A.Undo()).drawing, m.drawing);
});

test("a diagonal crossing between grid points joins exactly where the wires meet", () => {
  const m = run(start(),
    tool("junction"), press(100, 200), tool("junction"), press(320, 200),
    tool("junction"), press(100, 100), tool("junction"), press(320, 300),
    pin("J1"), pin("J2"), pin("J3"), pin("J4"));
  const joined = run(m, tool("junction"), press(210, 200, "W2"));
  assert.deepEqual(joined.drawing.junctions.at(-1).at, point(210, 200));
  assert.equal(new Set(Object.values(nets(joined.drawing))).size, 1);
});

test("interrupting a wire or loading invalid references keeps the last good circuit", () => {
  const m = loop();
  const pending = run(m, pin("V1.a"), press(100, 340), A.Undo());
  assert.equal(pending.pending.bends.length, 0);
  assert.equal(run(pending, A.Cancel()).drawing, m.drawing);
  assert.equal(run(m, pin("unknown.a")).pending, null);
  const bad = { ...m.drawing, symbols: [] };
  assert.equal(run(m, A.Load({ drawing: bad })).drawing, m.drawing);
  assert.equal(run(m, A.Clear(), A.Undo()).drawing, m.drawing);
});
