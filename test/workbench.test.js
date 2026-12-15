import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { analyzeBench, holePosition } from "../dist/bench.js";
import { layout } from "../dist/first-light.js";
import { Act as A, initialBench, route, updateBench } from "../dist/workbench.js";

const run = (m, ...steps) => steps.reduce(updateBench, m);
const tool = tool => A.Tool({ tool });
const pick = id => A.Pick({ id });
const hole = address => A.Hole({ address });
const drag = (id, index = -1) => A.Drag({ id, index, at: { x: 0, y: 0 } });
const up = (x, y) => A.Up({ point: { x, y } });
const current = m => analyzeBench(m.bench).report.measurements.amps.D1;

function build() {
  const example = layout(false);
  const tools = ["source", "switch", "resistor", "led"];
  return run(initialBench(), A.AddBoard(),
    ...example.packages.flatMap(({ holes }, i) => [tool(tools[i]), ...holes.map(hole)]),
    ...example.jumpers.flatMap(({ from, to }) => [tool("jumper"), hole(from), hole(to)]));
}

test("recreate First light through the editor, interrupt each jumper and recover with undo", () => {
  const m = build();
  assert.equal(m.bench.jumpers.length, 5);
  assert.ok(Math.abs(current(m) - 3 / 330) < 1e-10);
  for (const wire of m.bench.jumpers) {
    const broken = run(m, pick(wire.id), A.Delete());
    assert.equal(current(broken), 0);
    assert.equal(current(run(broken, A.Undo())), current(m));
    assert.equal(current(run(broken, A.Undo(), A.Redo())), 0);
  }
  const cli = spawnSync(process.execPath, ["dist/cli.js", "--bench", "-"], {
    input: JSON.stringify(m.bench), encoding: "utf8",
  });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).report.measurements.amps.D1, current(m));
});

test("component settings, placement errors, moves, rotation and polarity changes use the same simulation", () => {
  const m = build();
  const hot = run(m, pick("R1"), A.Value({ value: 100 }));
  assert.ok(Math.abs(current(hot) - 0.03) < 1e-10);
  assert.equal(current(run(m, pick("S1"), A.Toggle())), 0);
  assert.equal(current(run(m, pick("D1"), A.Flip())), 0);
  const bad = run(m, tool("switch"), hole("B1.a1"), hole("B1.a2"));
  assert.equal(bad.first, "B1.a1");
  assert.ok(bad.notice);
  assert.equal(bad.bench, m.bench);
  const fixed = run(bad, hole("B1.a3"));
  assert.equal(fixed.selected, "S2");
  const moved = run(fixed, tool("move"), hole("B1.d1"), A.Rotate());
  assert.deepEqual([moved.bench.parts.at(-1).a, moved.bench.parts.at(-1).b], ["B1.d1", "B1.b1"]);
  assert.equal(run(moved, A.Delete()).bench.parts.length, 4);
});

test("the headless converter produces an editable drawing accepted by the schematic CLI", () => {
  const simulate = (mode, input) => {
    const result = spawnSync(process.execPath, ["dist/cli.js", mode, "-"], { input, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const m = build();
  const drawing = simulate("--convert", JSON.stringify(m.bench));
  const result = JSON.parse(simulate("--schematic", drawing));
  assert.equal(result.measurements.amps.D1, current(m));
  assert.deepEqual(JSON.parse(drawing).symbols.find(s => s.part.id === "R1").origin, { a: "B1.c9", b: "B1.c17" });
  const prompt = run(m, A.Replace());
  assert.equal(prompt.replacing, true);
  assert.equal(run(prompt, A.Cancel()).bench, m.bench);
  assert.equal(run(prompt, A.CopyError()).replacing, false);
});

test("auto routes follow board edits while manual bends and jumper colors survive reload", () => {
  const m = run(initialBench(), A.AddBoard(), A.AddBoard(), tool("jumper"),
    A.Color({ color: "blue" }), hole("B1.c1"), hole("B2.b1"));
  const wire = m.bench.jumpers[0];
  assert.equal(wire.color, "blue");
  const original = route(m.bench, wire);
  assert.equal(original.length, 4);
  const adjusted = run(m, drag("W1", 0), up(51, 27), A.Bend(), A.Color({ color: "red" }));
  const after = run(adjusted, drag("B2"), up(140, 10), A.Rotate());
  const data = JSON.parse(JSON.stringify(after.bench));
  const saved = data.jumpers[0];
  const path = route(data, saved);
  assert.equal(saved.color, "red");
  assert.equal(saved.bends.length, 3);
  assert.deepEqual(saved.bends, adjusted.bench.jumpers[0].bends);
  assert.notDeepEqual(original.at(-1), path.at(-1));
  assert.deepEqual(path.at(-1), holePosition(data, "B2.b1"));
  const reset = run(after, pick("W1"), A.ResetRoute(), tool("to"), hole("B2.c3"));
  assert.equal(reset.bench.jumpers[0].to, "B2.c3");
  assert.deepEqual(reset.bench.jumpers[0].bends, []);
});

test("pan across boards while placing a jumper, then probe the connected strip", () => {
  const m = run(initialBench(), A.AddBoard(), A.AddBoard(), tool("jumper"), hole("B1.c1"));
  for (const moves of [[drag(""), up(40, 20)], [tool("pan"), drag("B1"), up(40, 20), A.Cancel()]]) {
    const connected = run(m, ...moves, hole("B2.c2"), hole("B2.a2"));
    assert.equal(connected.contact, "B2.a2");
    assert.deepEqual(connected.offset, { x: 40, y: 20 });
    const { holes } = analyzeBench(connected.bench);
    assert.equal(holes["B2.a2"], holes["B1.e1"]);
  }
});

test("Fit and Zoom out respect the same lower bound even with five boards", () => {
  const size = { x: 375, y: 500 };
  const m = run(initialBench(), ...Array.from({ length: 5 }, () => A.AddBoard()), A.Resize({ size, delta: 0 }));
  assert.ok(m.zoom < 0.1);
  assert.ok(run(m, A.Resize({ size, delta: -0.2 })).zoom < m.zoom);
});
