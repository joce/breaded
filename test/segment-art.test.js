import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { dipBody } from "../dist/bench-art.js";
import { guide } from "../dist/letters.js";
import { symbolGlyph } from "../dist/symbols.js";

const cases = [9, 14, 16].flatMap(size => ["CC", "CA"].flatMap(polarity => {
  const pins = "ed cpba fg" + (size === 9 ? "hi" : size === 14 ? "hijklmn" : "hijklmnoq");
  const part = { kind: "ic", id: "D", chip: "SEG" + size + "-" + polarity };
  return [...pins].flatMap((lit, i) => lit === " " ? [] : [{ part, lit, pin: i + 1 }]);
}));

const Next = UiSchema.TaggedEnum({ Next: {} });
const Preview = Html.component({ name: "LensTest", model: Schema.Int, message: Next }).make({
  init: () => 0,
  update: $ => $.model + 1,
  view: (h, i) => {
    const { part, lit } = cases[i];
    return h.div.children(
      h.svg.children(symbolGlyph(h, part, 0, false, false, lit)),
      h.svg.children(dipBody(h, part, 0, false, () => false, () => () => {}, lit)),
      guide(h, part, lit),
      h.button.on("click", Next.Next()).children("Next"),
    );
  },
});

test("every segment and DP lights a distinct matching stroke in the symbol, package and preview", () =>
  Effect.runPromise(Effect.gen(function* () {
    const ui = yield* HtmlPlay.make(Preview, {});
    const locations = new Set();
    for (const [i, item] of cases.entries()) {
      if (i) yield* ui.click("Next");
      yield* ui.type(HtmlLocator.label("Preview segment pin"), String(item.pin));
      assert.match(ui.root.text(), /Lit in this circuit/);
      const lenses = ui.root.all(HtmlLocator.role("img"));
      assert.equal(lenses.length, 3);
      const strokes = lenses.map(lens => {
        const bars = lens.children[2].children
          .filter(bar => bar.children.some(c => c.attrs.fill === "#ff6542"))
          .map(bar => bar.attrs.transform);
        if (lens.children[3].attrs.fill === "#ff6542") bars.push("DP");
        assert.equal(bars.length, 1, item.part.chip + " pin " + item.pin);
        return bars[0];
      });
      assert.deepEqual(strokes, Array(3).fill(strokes[0]));
      locations.add(item.part.chip + " " + strokes[0]);
    }
    assert.equal(locations.size, 84);
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))));
