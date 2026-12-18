import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readBoard } from "../dist/portable.js";
import { Act, initialBench, updateBench } from "../dist/workbench.js";

const stored = readFileSync("examples/clock-board.breaded.json", "utf8");
const board = { ...initialBench(readBoard(JSON.parse(stored)).data), stored };
const generate = m => updateBench(m, Act.Generate());

test("schematic generation requires a saved board with parts and the Files dialog closed", () => {
  for (const m of [initialBench(), { ...board, saved: false }, { ...board, filing: true }]) {
    assert.equal(generate(m), m);
  }
  assert.equal(updateBench(board, Act.ConfirmReplace()), board);
});

test("generation pauses playback and locks the board until the copy is ready or cancelled", () => {
  const running = updateBench(board, Act.ClockAt({ request: "run", now: 100 }));
  const busy = generate(running);
  assert.equal(busy.generating, true);
  assert.equal(busy.play.last, null);
  assert.equal(busy.bench, running.bench);
  for (const act of [Act.Generate(), Act.ConfirmReplace(), Act.Clear(), Act.Undo(), Act.ClockStep(),
    Act.ClockAt({ request: "run", now: 200 }), Act.ClockAt({ request: "tick", now: 5000 }),
    Act.Files({ open: true }), Act.Imported({ bench: initialBench().bench, stored: "", requires: [] })]) {
    assert.equal(updateBench(busy, act), busy, act._tag);
  }
  const cancelled = updateBench(busy, Act.Cancel());
  assert.equal(cancelled.generating, false);
  assert.equal(cancelled.hasCopy, false);
  assert.equal(cancelled.bench, board.bench);
  assert.equal(updateBench(cancelled, Act.Clear()).bench.parts.length, 0);
  const complete = updateBench(generate(cancelled), Act.Copied());
  assert.equal(complete.hasCopy, true);
  assert.equal(complete.generating, false);
  assert.equal(complete.play.last, null);
});

test("replacement needs explicit confirmation of the existing copy and leaves drafts intact on failure", () => {
  const prompt = updateBench(generate(board), Act.Replace({ expected: "existing" }));
  assert.equal(prompt.replacing, true);
  assert.equal(prompt.generating, false);
  assert.equal(generate(prompt), prompt);
  assert.equal(updateBench(prompt, Act.Clear()), prompt);
  assert.equal(updateBench(prompt, Act.Cancel()).expectedCopy, null);
  const busy = updateBench(prompt, Act.ConfirmReplace());
  assert.equal(busy.generating, true);
  assert.equal(busy.replacing, false);
  assert.equal(busy.expectedCopy, "existing");
  for (const act of [Act.CopyError(), Act.CopyTooLarge()]) {
    const failed = updateBench(busy, act);
    assert.equal(failed.generating, false);
    assert.equal(failed.expectedCopy, null);
    assert.equal(failed.hasCopy, true);
    assert.equal(failed.stored, stored);
    assert.equal(failed.bench, board.bench);
    assert.ok(failed.notice);
    assert.equal(generate(failed).generating, true);
    assert.equal(generate(failed).expectedCopy, null);
  }
  const conflict = updateBench(busy, Act.Saved({ result: "conflict", text: "" }));
  assert.equal(conflict.generating, false);
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.stored, stored);
  assert.equal(generate(conflict), conflict);
});
