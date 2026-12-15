import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { Effect } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { boardAnalysis } from "../dist/bench-canvas.js";
import { initialBench, updateBench } from "../dist/workbench.js";
import { Analyzer } from "../dist/logic-panel.js";
import { decoderGates, hexDigit } from "../dist/segments.js";
import project from "../examples/computer-board.breaded.json" with { type: "json" };

test("the checked-in computer reproduces the physical layout of the design", () => {
  execFileSync(process.execPath, ["scripts/computer-layout.js", "--check"]);
});

test("back, restart, edit, and replacing named probes follow the selected step", () => {
  const start = initialBench(project.data);
  const seek = (m, step) => updateBench(m, { _tag: "Instruction", step });
  const run = seek(start, 16);
  assert.equal(boardAnalysis(run).report.logic.displays.LowerDigit.hex, "A");
  assert.equal(boardAnalysis(seek(run, 4)).report.logic.displays.LowerDigit.hex, "C");
  assert.equal(boardAnalysis(seek(run, 0)).report.logic.displays.LowerDigit.hex, "0");
  assert.equal(run.bench, start.bench);
  assert.equal(run.past.length, 0);
  for (const id of ["LowerDigit", "AL", "PC"]) {
    const { a, part } = project.data.parts.find(p => p.part.id === id);
    const removed = updateBench({ ...run, selected: id }, { _tag: "Delete" });
    assert.equal(removed.instruction, 0);
    assert.match(boardAnalysis(removed).computer, new RegExp("Missing computer probe " + id));
    const chosen = updateBench(removed, { _tag: "PlaceChip", chip: part.chip });
    const repaired = updateBench(chosen, { _tag: "Hole", address: a });
    assert.equal(repaired.selected, id);
    const last = boardAnalysis(repaired).computer.steps.at(-1);
    assert.equal(last.halted, true);
    assert.equal(last.display, "2A");
  }
});

test("hex decoder lights A through F and the decimal model keeps those codes blank", () => {
  const patterns = ["abcefg", "cdefg", "adef", "bcdeg", "adefg", "aefg"];
  for (const [index, lit] of patterns.entries()) {
    const bits = (10 + index).toString(2).split("").reverse();
    const bars = hex => decoderGates("D", x => x, false, hex)
      .map((gate, i) => gate.evaluate(bits) === "1" ? "abcdefg"[i] : "").join("");
    assert.equal(bars(true), lit);
    assert.equal(hexDigit(lit), "ABCDEF"[index]);
    assert.equal(bars(false), "");
  }
});

test("the analyzer labels hexadecimal letters from the physical display", () =>
  Effect.runPromise(Effect.gen(function* () {
    const { circuit } = boardAnalysis(initialBench(project.data));
    const ui = yield* HtmlPlay.make(Analyzer, { circuit });
    yield* ui.click("Open logic analyzer");
    yield* ui.type(HtmlLocator.label("Time span"), "10000");
    for (const [cursor, letter] of [["4200", "C"], ["7200", "A"]]) {
      yield* ui.type(HtmlLocator.label("Logic cursor"), cursor);
      assert.ok(ui.root.text().includes("LowerDigit · " + letter));
    }
  }).pipe(Effect.scoped, Effect.provide(TestHost.layer()))));
