import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { analyzeBench, mountDip, occupiedHoles } from "../dist/bench.js";
import { checkLibrary } from "../dist/library.js";
import { inspect } from "../dist/circuit.js";
import { compileDrawing, nets } from "../dist/drawing.js";
import { pinout } from "../dist/logic-panel.js";

const library = checkLibrary(JSON.parse(readFileSync("examples/models.breaded.json", "utf8")));
const chip = library.chips.find(c => c.id === "LowPass");
const filter = mountDip({ id: "U1", kind: "ic", chip }, "B1.e8");
const Wire = UiSchema.TaggedEnum({ Connect: { from: Schema.String } });
const Preview = Html.component({ name: "PinoutTest", model: Schema.String, message: Wire }).make({
  init: () => "",
  update: (_, msg) => msg.from,
  view: (h, from) => {
    if (from === "schematic") {
      const drawing = {
        symbols: [filter.part, { kind: "source", id: "V1", volts: 5 }]
          .map((part, i) => ({ part, at: { x: i * 200, y: 100 }, turn: 0 })),
        wires: ["V1.a", "V1.b", "V1.a"].map((to, i) =>
          ({ id: "W" + (i + 1), from: "U1." + (i + 1), to, bends: [] })),
        junctions: [],
      };
      return pinout(h, filter.part, inspect(compileDrawing(drawing)), undefined, nets(drawing));
    }
    const { pins, report } = analyzeBench({
      boards: [{ id: "B1", at: { x: 0, y: 0 }, turn: 0, split: false }],
      parts: [filter, { part: { id: "V1", kind: "source", volts: 5 }, a: "B1.a8", b: "B1.a9" }],
      jumpers: from ? [{ id: "W1", from, to: "B1.h9", color: "green", bends: [] }] : [],
    });
    return pinout(h, filter.part, report, occupiedHoles(filter), pins);
  },
});

test("the RC filter's NC pin shows its external strip voltage only while wired", () =>
  Effect.runPromise(Effect.gen(function* () {
    const { root } = yield* HtmlPlay.make(Preview, {});
    for (const [from, expected] of [["B1.b8", "5 V"], ["B1.b9", "0 V"], ["", "—"]]) {
      root.send(Wire.Connect({ from }));
      yield* TestHost.settle;
      const row = root.get(Locator.text("B1.f9")).parent;
      assert.deepEqual(row.children.map(Locator.textOf), ["3", "NC", expected, "B1.f9"]);
    }
    root.send(Wire.Connect({ from: "schematic" }));
    yield* TestHost.settle;
    assert.deepEqual(root.get(Locator.text("NC")).parent.children.map(Locator.textOf), ["3", "NC", "5 V"]);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))));
