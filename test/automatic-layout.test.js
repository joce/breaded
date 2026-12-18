import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Effect } from "effect";
import { compileBench, emptyBench } from "../dist/bench.js";
import { fromBoard, preservesConnections } from "../dist/convert.js";
import { compileDrawing, nets, path, position } from "../dist/drawing.js";
import { autoPlace } from "../dist/layout.js";
import { isDisplay, symbolExtent } from "../dist/packages.js";
import { boardFile, draftText, drawingFile, readBoard, readDrawing } from "../dist/portable.js";
import { Action as A, start, updateSketch } from "../dist/sketch.js";

const example = name => readBoard(JSON.parse(readFileSync(`examples/${name}-board.breaded.json`, "utf8")));
const place = bench => Effect.runPromise(autoPlace(bench));
const fit = drawing => updateSketch(start(drawing), A.Fit({ top: 195, size: { x: 964, y: 460 } })).zoom;
const displays = drawing => drawing.symbols.filter(s => s.part.kind === "ic" && isDisplay(s.part.chip))
  .sort((a, b) => a.at.x - b.at.x || a.at.y - b.at.y).map(s => s.part.id);

// Visit endpoints once by ID. At a crossing only two perpendicular wire interiors
// may coincide. Sampling every half grid step also catches one-step overlaps.
function checkRoutes(drawing, pins) {
  const occupied = new Map();
  let crossings = 0;
  function mark(x, y, kind) {
    const key = x + "," + y;
    const previous = occupied.get(key);
    if (previous === undefined) occupied.set(key, kind);
    else if ((previous === "|" && kind === "-") || (previous === "-" && kind === "|")) {
      crossings++;
      occupied.set(key, "+");
    } else assert.fail(`${previous} overlaps ${kind} at ${key}`);
  }
  function onGrid({ x, y }) {
    assert.ok(x % 20 === 0 && y % 20 === 0, `off grid at ${x},${y}`);
  }
  for (const { at, part, turn } of drawing.symbols) {
    onGrid(at);
    // Last 10-unit sample inside each selectable edge in symbolGlyph.
    let width = 40, top = 40, bottom = 40;
    if (part.kind === "ic") {
      const extent = symbolExtent(part) - 10;
      width = turn % 2 ? extent : 60;
      top = bottom = turn % 2 ? 60 : extent;
    } else if (part.kind === "resistor" && !(turn % 2) && (part.id + " " + part.ohms + " Ω").length <= 12) {
      top = 30;
      bottom = 10;
    }
    for (let x = -width; x <= width; x += 10) {
      for (let y = -top; y <= bottom; y += 10) mark(at.x + x, at.y + y, part.id);
    }
  }
  for (const id of [...Object.keys(pins), ...drawing.junctions.map(j => j.id)]) {
    const point = position(drawing, id);
    onGrid(point);
    mark(point.x, point.y, id);
  }
  for (const wire of drawing.wires) {
    for (const point of wire.bends) {
      onGrid(point);
      mark(point.x, point.y, wire.id);
    }
    const line = path(drawing, wire);
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i];
      const dx = 10 * Math.sign(b.x - a.x), dy = 10 * Math.sign(b.y - a.y);
      assert.ok(Boolean(dx) !== Boolean(dy), wire.id + " has a diagonal or zero-length segment");
      for (let x = a.x + dx, y = a.y + dy; x !== b.x || y !== b.y; x += dx, y += dy) {
        mark(x, y, dx ? "-" : "|");
      }
    }
  }
  return crossings;
}

// Sort by pin so the names chosen for the physical and drawn nets don't matter.
const partition = pins => [...Map.groupBy(Object.keys(pins).sort(), pin => pins[pin]).values()];
const contents = drawing => drawing.symbols.map(({ part, origin }) => ({ part, origin }));

async function verify(bench) {
  const before = structuredClone(bench);
  const drawing = await place(bench);
  assert.deepEqual(bench, before);
  const baseline = fromBoard(bench);
  assert.deepEqual(contents(drawing), contents(baseline));
  drawing.symbols.forEach(({ part }, i) => assert.notEqual(part, bench.parts[i].part));
  assert.deepEqual(readDrawing(JSON.parse(JSON.stringify(drawingFile(drawing)))).data, drawing);

  const { pins } = compileBench(bench);
  const groups = partition(pins);
  const circuit = compileDrawing(drawing);
  assert.deepEqual(partition(circuit.connections), groups);
  const names = nets(drawing);
  const connected = new Set(Object.values(circuit.connections));
  for (const { id } of drawing.junctions) assert.ok(connected.has(names[id]), "orphan " + id);
  assert.deepEqual(drawing.junctions.filter(j => j.strip).map(j => [names[j.id], j.strip]).sort(),
    groups.filter(group => group.length === 1).map(([pin]) => [pin, pins[pin]]).sort());
  return { drawing, baseline, crossings: checkRoutes(drawing, pins) };
}

test("empty boards stay empty and a series circuit keeps its compact loop", async () => {
  assert.deepEqual(await place(emptyBench()), { symbols: [], wires: [], junctions: [] });
  const { baseline, drawing, crossings } = await verify(example("ac-rlc").data);
  assert.deepEqual(drawing, baseline);
  assert.equal(crossings, 0);
});

test("small isolated loops get enough room to avoid crossing one another", async () => {
  const bench = emptyBench();
  bench.boards.push({ id: "B", at: { x: 0, y: 0 }, turn: 0, split: false });
  for (let i = 0; i < 3; i++) bench.parts.push({
    part: { id: "R" + i, kind: "resistor", ohms: 10 }, a: "B.a" + (i + 1), b: "B.b" + (i + 1),
  });
  const { crossings } = await verify(bench);
  assert.equal(crossings, 0);
});

test("the conversion guard rejects shorts, split nets and lost isolated strips", () => {
  const { data } = example("timer");
  const drawing = fromBoard(data);
  const { pins } = compileBench(data);
  assert.ok(preservesConnections(drawing, pins));
  const short = { id: "fault", from: Object.keys(pins)[0], bends: [] };
  short.to = Object.keys(pins).find(id => pins[id] !== pins[short.from]);
  assert.ok(!preservesConnections({ ...drawing, wires: [...drawing.wires, short] }, pins));
  const bridge = drawing.wires.find(w => !w.from.includes(".") && !w.to.includes("."));
  assert.ok(bridge);
  assert.ok(!preservesConnections({ ...drawing, wires: drawing.wires.filter(w => w !== bridge) }, pins));
  const strip = drawing.junctions.find(j => j.strip);
  assert.ok(strip);
  delete strip.strip;
  assert.ok(!preservesConnections(drawing, pins));
});

test("--convert refuses a versioned fallback that could not be reopened", () => {
  const bench = emptyBench();
  for (let n = 1; n <= 25; n++) {
    const id = "B" + n;
    bench.boards.push({ id, at: { x: n * 1000, y: 0 }, turn: 0, split: false });
    for (let x = 1; x <= 30; x++) for (let row = 0; row < 5; row++) {
      bench.parts.push({
        part: { id: "R" + bench.parts.length, kind: "resistor", ohms: 220 },
        a: id + "." + "abcde"[row] + x, b: id + "." + "fghij"[row] + x,
      });
    }
  }
  const input = draftText(boardFile(bench));
  assert.ok(input);
  const result = spawnSync(process.execPath, ["dist/cli.js", "--convert", "-"], { input, encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /24,000 elements/);
});

test("a modified timer with a custom gate is laid out offline, editable and repeatable via --convert", async t => {
  const fetch = t.mock.method(globalThis, "fetch", () => assert.fail("unexpected network request"));
  const file = example("timer");
  file.requires = ["Invert"];
  const bench = file.data;
  bench.boards[0].turn = 3;
  bench.jumpers[0].id = "power";
  bench.parts.find(p => p.part.kind === "source").part.id = "W1";
  bench.parts.find(p => p.part.id === "U2").part.id = "J1";
  bench.parts.push({ part: { kind: "resistor", id: "load-x", ohms: 2200, deviation: 0.01 }, a: "B1.h22", b: "B1.d23" });
  bench.parts.reverse();
  const { drawing, baseline, crossings } = await verify(bench);
  assert.ok(new Set(drawing.symbols.map(s => s.at.y)).size > 1, "all components in a single row");
  assert.ok(crossings < checkRoutes(baseline, compileBench(bench).pins));
  assert.deepEqual(await place(structuredClone(bench)), drawing);
  assert.equal(fetch.mock.callCount(), 0);
  const converted = execFileSync(process.execPath, ["dist/cli.js", "--convert", "-"], { input: JSON.stringify(file) });
  assert.deepEqual(JSON.parse(converted), drawingFile(drawing, file.requires));
  const edited = [A.Select({ id: "load-x" }), A.SetValue({ value: 3300 })].reduce(updateSketch, start(drawing));
  assert.equal(edited.drawing.symbols[0].part.ohms, 3300);
  assert.equal(bench.parts[0].part.ohms, 2200);
});

test("display order follows a rotated board even when it disagrees with IDs and insertion order", async () => {
  const { data } = example("letters");
  data.boards[0].turn = 2;
  const { drawing } = await verify(data);
  assert.deepEqual(displays(drawing), ["Y", "R", "T"]);
});

test("segment resistors stay between driver and display after renaming, flipping and reordering parts", async () => {
  const { data } = example("count");
  data.parts.find(p => p.part.id === "U3").part.id = "n0";
  data.parts.find(p => p.part.id === "U4").part.id = "digits";
  const bars = data.parts.filter(p => p.part.kind === "resistor" && p.a.startsWith("B2."));
  bars.forEach((bar, i) => {
    bar.part.id = "signal-" + (7 - i);
    if (i % 2 === 0) [bar.a, bar.b] = [bar.b, bar.a];
  });
  data.parts.reverse();
  const { drawing } = await verify(data);
  const x = id => drawing.symbols.find(s => s.part.id === id).at.x;
  assert.equal(bars.length, 7);
  for (const { part } of bars) assert.ok(x("n0") < x(part.id) && x(part.id) < x("digits"), part.id);
});

for (const [name, limit, order] of [
  ["clock", 200, ["HT", "HU", "MT", "MU", "ST", "SU"]],
  ["computer", 1500, ["UpperDigit", "LowerDigit"]],
]) {
  test(`${name} copy keeps the displays in order, limits crossings and more than doubles Fit zoom`, async () => {
    const { drawing, baseline, crossings } = await verify(example(name).data);
    assert.deepEqual(displays(drawing), order);
    assert.ok(crossings < limit, `${crossings} wire crossings`);
    const gain = fit(drawing) / fit(baseline);
    assert.ok(gain > 2, `Fit zoom improved by only ${gain}×`);
  });
}
