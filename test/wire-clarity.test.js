import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { Html } from "effect/ui/html";
import { HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { inspect } from "../dist/circuit.js";
import { compileDrawing, nets } from "../dist/drawing.js";
import { measure } from "../dist/measure.js";
import { paper } from "../dist/paper.js";
import { Action, Sketch, start, updateSketch } from "../dist/sketch.js";

const point = (x, y) => ({ x, y });
const symbol = (part, x, y) => ({ part, at: point(x, y), turn: 0 });
const wire = (id, from, to, ...bends) => ({ id, from, to, bends });
const source = symbol({ id: "V1", kind: "source", volts: 5 }, 260, 220);
const resistor = (id, x, y) => symbol({ id, kind: "resistor", ohms: 330 }, x, y);

function onPaper(drawing, check) {
  const Preview = Html.component({ name: "WireTest", model: Sketch, message: Action }).make({
    init: () => start(drawing),
    update: ($, msg) => updateSketch($.model, msg),
    view: (h, m) => paper(h, m).canvas,
  });
  return Effect.runPromise(Effect.gen(function* () {
    const ui = yield* HtmlPlay.make(Preview, {});
    yield* check(ui);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer())));
}

function* overlays(root) {
  root.send(Action.Overlay({ layer: "voltage" }));
  root.send(Action.Overlay({ layer: "current" }));
  yield* TestHost.settle;
}

function cutouts(root, stroke) {
  for (let node = stroke; node; node = node.parent) {
    if (!node.attrs.mask) continue;
    const id = node.attrs.mask.match(/^url\(#(.+)\)$/)[1];
    const mask = root.get(Locator.attr("id", id));
    assert.equal(mask.tag, "mask");
    return Locator.tag("circle").all(mask).map(c => c.attrs);
  }
  return [];
}

test("a visible diagonal cannot snap a second junction into a masked gap", () => {
  const drawing = {
    symbols: [],
    junctions: [100, 300, 500].map((v, i) => ({ id: "J" + (i + 1), at: point(v, v) })),
    wires: [wire("W1", "J1", "J3")],
  };
  const before = updateSketch(start(drawing), Action.Tool({ tool: "junction" }));
  const press = x => updateSketch(before, Action.Down({ target: "W1", index: 0, point: point(x, x) }));
  assert.deepEqual(press(290).drawing, drawing);
  assert.match(press(290).notice, /junction/);
  assert.deepEqual(press(280).drawing.junctions.at(-1).at, point(280, 280));
});

test("a hidden crossing cannot intercept or join a visible diagonal branch", () => {
  const drawing = {
    symbols: [],
    junctions: [[200, 120], [100, 100], [20, 220], [220, 100]].map(([x, y], i) => ({ id: "J" + (i + 1), at: point(x, y) })),
    wires: [wire("W1", "J3", "J4"), wire("W2", "J2", "J1")],
  };
  const before = updateSketch(start(drawing), Action.Tool({ tool: "junction" }));
  const after = updateSketch(before, Action.Down({ target: "W2", index: 0, point: point(190, 118) }));
  const names = nets(after.drawing);
  assert.notEqual(names.W1, names.W2);
});

test("an unrelated wire leaves clearance around a junction, including its current overlay", () =>
  onPaper({
    symbols: [source, resistor("R1", 260, 420)],
    junctions: [{ id: "J1", at: point(320, 320) }],
    wires: [
      wire("W1", "V1.a", "R1.a", point(200, 320), point(500, 320), point(500, 500), point(200, 500)),
      wire("W2", "V1.b", "J1"), wire("W3", "J1", "R1.b"),
    ],
  }, function* (ui) {
    const { root } = ui;
    const dot = Locator.className("joint");
    function check(crossed) {
      const radius = Number(root.get(dot).attrs.r);
      for (const layer of ["insulation", "copper", ...(root.model().current ? ["flow-dots"] : [])]) {
        const strokes = root.all(Locator.className(layer));
        const gapped = strokes.filter(s =>
          cutouts(root, s).some(c => c.fill === "black" && +c.cx === 320 && +c.cy === 320 && +c.r > radius));
        assert.equal(strokes.length, 3);
        assert.equal(gapped.length, crossed ? 1 : 0, layer);
        if (crossed) assert.match(gapped[0].attrs.points, /200,320/);
      }
      if (crossed) {
        const hit = root.all(Locator.tag("line")).map(s => s.attrs).filter(s => +s.y1 === 320 && +s.y2 === 320);
        assert.deepEqual(hit.map(s => [+s.x1, +s.x2]), [[200, 306], [334, 500]]);
      }
      const { drawing } = root.model();
      const circuit = compileDrawing(drawing);
      const meter = measure(circuit, inspect(circuit), "W1", "J1", "R1", nets(drawing));
      assert.equal(meter.volts, 5);
      assert.ok(Math.abs(meter.amps - 5 / 330) < 1e-10);
    }
    check(true);
    yield* overlays(root);
    check(true);
    for (const [from, to] of [[320, 300], [300, 320]]) {
      yield* ui.fire(dot, "pointerdown", { button: 0, x: 320, y: from });
      yield* ui.fire(Locator.tag("svg"), "pointerup", { x: 320, y: to });
      check(to === 320);
    }
  }));

test("overlapping leads to parallel resistors keep both branches continuous and selectable", () =>
  onPaper({
    symbols: [source, resistor("R1", 400, 280), resistor("R2", 400, 380)],
    junctions: [{ id: "J1", at: point(520, 280) }],
    // Interleave the return so grouping the wires must preserve their original readings.
    wires: [
      wire("W1", "V1.a", "R1.a", point(200, 280)),
      wire("W3", "V1.b", "J1", point(520, 220)),
      wire("W2", "V1.a", "R2.a", point(200, 380)),
      wire("W4", "J1", "R1.b"), wire("W5", "R2.b", "J1", point(520, 380)),
    ],
  }, function* (ui) {
    const { root } = ui;
    const branches = ["200,220 200,280 340,280", "200,220 200,380 340,380"];
    function check() {
      const layers = root.all(Locator.tag("polyline")).map(p => p.attrs)
        .filter(p => p.class === "insulation" || p.class === "copper");
      const shared = layers.filter(p => branches.includes(p.points));
      assert.deepEqual(shared.map(p => p.class), ["insulation", "insulation", "copper", "copper"]);
      assert.deepEqual(shared.slice(2).map(p => p.points).sort(), branches);
      // A different net still needs its own insulating pass over the first.
      assert.ok(layers.findIndex(p => p.class === "copper") < layers.findLastIndex(p => p.class === "insulation"));
    }
    check();
    yield* overlays(root);
    check();
    const colors = root.all(Locator.className("copper")).map(p => p.attrs);
    const tint = path => colors.find(p => p.points === path).stroke;
    assert.equal(tint(branches[0]), tint(branches[1]));
    assert.notEqual(tint(branches[0]), tint("320,220 520,220 520,280"));
    const flows = root.all(Locator.className("flow-dots")).map(p => p.attrs.points);
    assert.deepEqual(flows.filter(p => p.startsWith("200,220 ")).sort(), branches);
    assert.ok(flows.includes("520,280 520,220 320,220"));
    for (const [y, id] of [[280, "W1"], [380, "W2"]]) {
      const line = Locator.and(Locator.tag("line"), Locator.attr("x2", "340"), Locator.attr("y2", String(y)));
      yield* ui.fire(line, "pointerdown", { button: 0, x: 300, y });
      assert.equal(root.model().selected, id);
    }
  }));
