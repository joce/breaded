import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { ChipBuilder } from "../dist/chip-builder.js";
import { compileChip } from "../dist/combinational.js";
import { emptyLibrary } from "../dist/library.js";

const { label, role } = HtmlLocator;
const button = name => role("button", { name });
const build = steps => Effect.runPromise(Effect.gen(steps).pipe(Effect.scoped, Effect.provide(TestHost.layer())));
const editor = (library = emptyLibrary()) => HtmlPlay.make(ChipBuilder, { library });

test("both builder examples save the same physical pinout and all four XOR results", () => build(function* () {
  const ui = yield* editor();
  yield* ui.click("Save chip");
  const table = ui.root.emitted[0].chip;
  const next = yield* editor({ ...emptyLibrary(), chips: [table] });
  assert.match(next.root.text(), /already exists/);
  yield* next.expect(button("Save chip")).toBeDisabled();
  yield* next.click(button("Gates"));
  yield* next.click("Save chip");
  const gates = next.root.emitted[0].chip;
  assert.deepEqual([table.id, gates.id], ["XOR_Table", "XOR_Gates"]);
  assert.deepEqual([table.model.kind, gates.model.kind], ["table", "gates"]);
  assert.deepEqual(table.pins, gates.pins);
  assert.deepEqual(table.pins.map(p => p.number), [1, 2, 3, 4, 8]);
  for (const chip of [table, gates]) {
    const logic = compileChip(chip);
    assert.deepEqual(["00", "01", "10", "11"].map(bits => logic.evaluate([...bits])[0]), ["0", "1", "1", "0"]);
  }
}));

test("edited truth table values follow the pins through renaming and reordering", () => build(function* () {
  const ui = yield* editor();
  yield* ui.type(label("Chip ID"), "Compare");
  yield* ui.click(button("Y for A=0, B=1"));
  yield* ui.click("+ Add pin");
  yield* ui.type(label("Pin row 6 role"), "output");
  yield* ui.type(label("Pin row 6 label"), "Z");
  yield* ui.click(button("Z for A=0, B=0"));
  yield* ui.type(label("Pin row 1 number"), "7");
  yield* ui.type(label("Pin row 3 number"), "6");
  yield* ui.type(label("Pin row 1 label"), "Q");
  yield* ui.click(button("Gates"));
  yield* ui.click(button("Truth table"));
  yield* ui.click("Save chip");
  const chip = ui.root.emitted[0].chip;
  assert.equal(chip.id, "Compare");
  const { inputs, outputs, evaluate } = compileChip(chip);
  assert.deepEqual(inputs, [2, 7]);
  assert.deepEqual(outputs, [5, 6]);
  assert.deepEqual(evaluate(["0", "0"]), ["1", "0"]);
  assert.deepEqual(evaluate(["1", "0"]), ["0", "0"]);
  assert.deepEqual(evaluate(["0", "1"]), ["0", "1"]);
}));

test("a ninth input stops table expansion without blocking gates or cancel", () => build(function* () {
  const ui = yield* editor();
  yield* ui.click(button("Gates"));
  for (let i = 0; i < 7; i++) yield* ui.click("+ Add pin");
  yield* ui.click(button("Truth table"));
  assert.match(ui.root.text(), /up to 8 inputs/);
  yield* ui.expect(button("Save chip")).toBeDisabled();
  yield* ui.expect(role("table")).toHaveCount(0);
  yield* ui.click(button("Gates"));
  yield* ui.expect(button("Save chip")).toBeDisabled(false);
  yield* ui.click("Cancel");
  assert.deepEqual(ui.root.emitted, [{ _tag: "Cancel" }]);
}));

test("the builder flags bad pin numbers, missing supplies, unknown signals and loops before save", () => build(function* () {
  const ui = yield* editor();
  for (const [number, warning] of [["61", /1 to 60/], ["1.5", /whole number/], ["2", /duplicate pin number/]]) {
    yield* ui.type(label("Pin row 1 number"), number);
    assert.match(ui.root.text(), warning);
    yield* ui.expect(button("Save chip")).toBeDisabled();
  }
  yield* ui.type(label("Pin row 1 number"), "1");
  yield* ui.click(button("Remove pin GND"));
  yield* ui.expect(button("Save chip")).toBeDisabled();
  yield* ui.click(button("Remove pin VCC"));
  yield* ui.click(button("Gates"));
  yield* ui.type(label("Gate 1 input 1"), "missing");
  assert.match(ui.root.text(), /unknown gate input missing/);
  yield* ui.type(label("Gate 1 input 1"), "Y");
  assert.match(ui.root.text(), /cycle/);
  yield* ui.expect(button("Save chip")).toBeDisabled();
  yield* ui.click(button("Remove gate 1"));
  yield* ui.click(button("Remove gate 1"));
  yield* ui.type(label("Gate 1 operation"), "not");
  yield* ui.type(label("Gate 1 input 1"), "A");
  yield* ui.click("Save chip");
  const { chip } = ui.root.emitted[0];
  assert.equal(chip.pins.length, 3);
  assert.deepEqual(chip.model.gates, [{ op: "not", inputs: ["A"], output: "Y" }]);
}));
