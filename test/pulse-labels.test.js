import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { Effect } from "effect";
import { Html } from "effect/ui/html";
import { HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { Device } from "../dist/circuit.js";
import { pulseSummary } from "../dist/component-labels.js";
import { readBoard } from "../dist/portable.js";

test("pulse labels describe the starting level and its share of the cycle", () => {
  const file = readFileSync("examples/clock-divider-board.breaded.json", "utf8");
  const { parts } = readBoard(JSON.parse(file)).data;
  const clock = parts.find(p => p.part.id === "V1").part;
  const reset = parts.find(p => p.part.id === "V2").part;
  assert.match(pulseSummary(clock), /^High 5 V .*Low 0 V/);
  assert.equal(pulseSummary(reset), "Low 0 V for 87.5% · High 5 V for 12.5%");
  assert.deepEqual([reset.volts, reset.pulse.low, reset.pulse.duty], [0, 5, 0.875]);
  assert.equal(pulseSummary({ ...clock, volts: clock.pulse.low }), "Constant at 0 V");
});

test("applying a pulse preserves its period when the levels are swapped", () =>
  Effect.runPromise(Effect.gen(function* () {
    // The inspector imports the example picker. Match Vite's raw text imports.
    const hooks = registerHooks({ load(url, context, next) {
      return url.endsWith(".json?raw")
        ? { shortCircuit: true, format: "module", source: "export default " + JSON.stringify(readFileSync(new URL(url), "utf8")) }
        : next(url, context);
    } });
    const { settings } = yield* Effect.promise(() => import("../dist/inspector.js").finally(() => hooks.deregister()));
    const source = { id: "V2", kind: "source", volts: 0, pulse: { low: 5, period: 4e-7, duty: 0.875 } };
    const Preview = Html.component({ name: "PulseTest", model: Device, message: Device }).make({
      init: () => source,
      update: (_, next) => next,
      view: (h, part) => settings(h, part, { parts: [part], connections: {}, selection: null }, part, () => part, p => p, part),
    });
    const ui = yield* HtmlPlay.make(Preview, {});
    yield* ui.fire(Locator.tag("form"), "submit", {
      fields: { first: "5", second: "0", period: "0.0004", duty: "25" },
    });
    yield* TestHost.settle;
    assert.deepEqual(ui.root.model(), { ...source, volts: 5, pulse: { low: 0, period: 4e-7, duty: 0.25 } });
    ui.root.get(Locator.text("Applied pulse · High 5 V for 25% · Low 0 V for 75%"));
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))));
