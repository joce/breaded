import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Effect } from "effect";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { analyzeBench } from "../dist/bench.js";
import { clockPanel } from "../dist/clock-panel.js";
import { readBoard } from "../dist/portable.js";
import { Act, Workbench, initialBench, updateBench } from "../dist/workbench.js";

const bench = readBoard(JSON.parse(readFileSync("examples/clock-board.breaded.json", "utf8"))).data;
const Clock = Html.component({ name: "ClockTest", model: Workbench, message: Act }).make({
  init: () => initialBench(bench),
  update: ($, act) => updateBench($.model, act),
  view: (h, m) => {
    const { circuit, report } = analyzeBench(m.bench);
    return clockPanel(h, m, circuit, report);
  },
});

for (const invalid of ["24:00:00", "25:00:00"]) {
  test(`the clock flags ${invalid} inline and clears the error after correction`, () =>
    Effect.runPromise(Effect.gen(function* () {
      const ui = yield* HtmlPlay.make(Clock, {});
      const field = HtmlLocator.label("24-hour time");
      const alert = HtmlLocator.role("alert");
      yield* ui.expect(alert).toHaveCount(0);
      // The form reads this uncontrolled input on submit. HtmlPlay.type requires an input listener.
      ui.root.get(field).props.value = invalid;
      yield* ui.click("Set time");
      yield* ui.expect(alert).toHaveText(/00:00:00.*23:59:59/);
      yield* ui.expect(field).toHaveAttribute("aria-invalid", "true");
      assert.equal(ui.root.get(field).attrs["aria-describedby"], ui.root.get(alert).attrs.id);
      assert.match(ui.root.text(), /Counters 23:59:55/);

      ui.root.get(field).props.value = "23:59:59";
      yield* ui.click("Set time");
      yield* ui.expect(alert).toHaveCount(0);
      assert.notEqual(ui.root.get(field).attrs["aria-invalid"], "true");
      assert.match(ui.root.text(), /Counters 23:59:59/);
      yield* ui.click("+1 s");
      assert.match(ui.root.text(), /Counters 00:00:00/);
      ui.root.get(field).props.value = "00:00:00";
      yield* ui.click("Set time");
      yield* ui.expect(alert).toHaveCount(0);
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))));
}

test("pausing before the first tick does not restore an error for a discarded time field", () => {
  const bad = updateBench(initialBench(bench), Act.ClockSet({ value: "24:00:00" }));
  assert.match(bad.notice, /23:59:59/);
  const running = updateBench(bad, Act.ClockAt({ request: "run", now: 0 }));
  const paused = updateBench(running, Act.ClockAt({ request: "pause", now: 100 }));
  assert.equal(paused.notice, "");
});
