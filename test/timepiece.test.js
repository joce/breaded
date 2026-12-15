import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { analyzeBench, compileBench } from "../dist/bench.js";
import { clockFace, stepClock } from "../dist/timepiece.js";
import { logicTrace } from "../dist/digital.js";
import { Act, initialBench, updateBench } from "../dist/workbench.js";
import { boardFile, draftText, readBoard } from "../dist/portable.js";

const bench = readBoard(JSON.parse(readFileSync("examples/clock-board.breaded.json", "utf8"))).data;
const face = displays => ["HT", "HU", "MT", "MU", "ST", "SU"].map(id => displays[id].digit).join("");
const digits = m => face(analyzeBench(m.bench).report.logic.displays);
const at = (m, request, now) => updateBench(m, Act.ClockAt({ request, now }));

test("the clock face magnifies the physical row even after replacing a display", () => {
  const reordered = { ...bench, parts: bench.parts.toReversed() };
  const { report } = analyzeBench(reordered);
  assert.equal(clockFace(reordered, report).face, "23:59:55");
  const moved = { ...reordered, boards: reordered.boards.map(b => b.id === "H1" ? { ...b, at: { x: 3000, y: 0 } } : b) };
  assert.equal(clockFace(moved, report).face, "59:55:23");
});

test("a reloaded snapshot keeps high carry outputs until each stage's next rising edge", () => {
  const line = c => ["Seconds.4", "Minutes.1", "Minutes.4", "Hours.1", "Hours.4"].map(pin => c.pins[pin]).join("");
  const end = logicTrace(compileBench(bench).circuit, 65_000_000_040);
  let current = bench, previous = 0;
  for (const seconds of [5, 6, 64, 65]) {
    const advanced = stepClock(current, seconds - previous);
    current = readBoard(JSON.parse(draftText(boardFile(advanced.bench)))).data;
    const expected = end.frames.findLast(f => f.time <= seconds * 1e9 + 40);
    assert.equal(line(analyzeBench(current).report.logic), line(expected));
    const resumed = logicTrace(compileBench(current).circuit, 40);
    assert.equal(line(resumed.frames.at(-1)), line(expected));
    previous = seconds;
  }
  const clear = stepClock(current, 0, "00:00:00");
  assert.equal(line(analyzeBench(clear.bench).report.logic), "00000");
  assert.equal(line(analyzeBench(stepClock(current, 3540).bench).report.logic), "11110");
});

test("clock playback keeps fractions across speed changes, pauses, manual steps and delayed refreshes", () => {
  let m = at(initialBench(bench), "run", 1000);
  m = at(m, "tick", 1770);
  m = at(m, "pause", 1875);
  assert.equal(m.play.fraction, 875);
  assert.equal(m.past.length, 0);
  assert.equal(at(m, "tick", 3000), m);
  m = updateBench(m, Act.ClockStep());
  assert.equal(digits(m), "235956");
  m = at(m, "run", 10000);
  m = at(m, 60, 10100);
  m = at(m, "tick", 10117); // 975 + 17 × 60 = 1995 ms
  assert.equal(digits(m), "235957");
  m = at(m, "pause", 10120);
  assert.equal(digits(m), "235958");
  assert.equal(m.play.fraction, 175);
  assert.equal(m.past.length, 2);
  m = at(m, 3600, 20000);
  m = at(m, "run", 40000);
  m = at(m, "tick", 65000);
  assert.equal(digits(m), "005958");
  assert.equal(m.play.fraction, 175);
  const reopened = initialBench(readBoard(JSON.parse(draftText(boardFile(m.bench)))).data);
  assert.equal(digits(reopened), "005958");
  assert.equal(reopened.play.last, null);
  m = updateBench(m, Act.Undo());
  assert.equal(m.play.last, null);
  assert.equal(digits(m), "235958");
  assert.equal(digits(updateBench(m, Act.Undo())), "235956");
});

test("editing, opening the analyzer or losing local storage pauses the clock", () => {
  const m = at(initialBench(bench), "run", 500);
  for (const act of [Act.Load({ bench: { ...bench } }), Act.Files({ open: true }),
    Act.Saved({ result: "conflict", text: "" })]) {
    const paused = updateBench(m, act);
    assert.equal(paused.play.last, null);
    assert.equal(at(paused, "tick", 12000), paused);
  }
  assert.equal(updateBench(m, Act.ClockStep()), m);
  const paused = at(m, "pause", 500);
  const invalid = updateBench(paused, Act.ClockSet({ value: "25:10:10" }));
  assert.match(invalid.notice, /HH:MM:SS/);
  assert.equal(invalid.bench, paused.bench);
  const next = updateBench(invalid, Act.ClockSet({ value: "12:34:59" }));
  assert.equal(next.notice, "");
  assert.equal(digits(updateBench(next, Act.ClockStep())), "123500");
});

test("CLI clock emits a reloadable project and the digits decoded from its wiring", () => {
  const run = (file, ...args) => JSON.parse(execFileSync(process.execPath, ["dist/cli.js", "--clock", ...args, "-"],
    { input: JSON.stringify(file) }));
  const first = run(boardFile(bench, ["Extra"]), "86400", "23:59:59");
  assert.equal(first.time, "23:59:59");
  assert.equal(face(first.displays), "235959");
  assert.deepEqual(first.board.requires, ["Extra"]);
  const second = run(first.board, "1");
  assert.equal(second.time, "00:00:00");
  assert.deepEqual(second.warnings, []);
  assert.deepEqual(second.diagnostics, []);
  assert.equal(face(second.displays), "000000");
  const broken = run(boardFile({ ...bench, jumpers: bench.jumpers.filter(w => w.id !== "SecondCarry") }), "5");
  assert.equal(broken.time, "23:59:00");
  assert.match(broken.warnings[0], /Minutes\.1/);
  assert.equal(face(broken.displays), "235900");
});
