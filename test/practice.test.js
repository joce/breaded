import assert from "node:assert/strict";
import test from "node:test";
import { defaults } from "../dist/lesson.js";
import { Action, practiceReading, startPractice, updatePractice } from "../dist/practice.js";

const exercises = [
  { change: { ohms: 660 }, answer: "Half as much", amps: 3 / 660, volts: 2 },
  { change: { closed: false }, answer: "Floating", amps: 0, volts: null },
  { change: { reversed: true }, answer: "No current, −5 V", amps: 0, volts: -5 },
];

function near(actual, expected) {
  assert.ok(Number.isFinite(actual));
  assert.ok(Math.abs(actual - expected) < 1e-10, `expected ${expected}, got ${actual}`);
}

function checkLed({ parts, amps, volts, lit }, current, voltage) {
  const led = parts.find(part => part.id === "D1");
  near(amps.D1, current);
  assert.equal(lit, current > 0);
  if (voltage === null) {
    const resistor = parts.find(part => part.id === "R1");
    assert.equal(volts[resistor.a], undefined);
    assert.equal(volts[resistor.b], undefined);
    near(amps.R1 * resistor.ohms, 0);
    assert.equal(volts[led.a], undefined);
    near(volts[led.b], 0);
  } else {
    near(volts[led.a] - volts[led.b], voltage);
  }
}

test("each prediction starts from First light and reveals the same experiment for every choice", () => {
  const original = { ...defaults };
  let state = startPractice("schematic");
  for (const [step, exercise] of exercises.entries()) {
    Object.freeze(state);
    assert.equal(state.step, step);
    assert.equal(state.answer, null);
    const before = practiceReading(state);
    assert.ok(before.question.trim());
    assert.equal(before.correct, null);
    assert.equal(before.explanation, null);
    assert.equal(before.outcome, null);
    assert.deepEqual(before.reading.project, { ...original, view: "schematic" });
    checkLed(before.reading, 3 / 330, 2);
    assert.deepEqual(updatePractice(state, Action.Next()), state);
    assert.equal(updatePractice(state, Action.Exit()), null);

    assert.equal(before.options.length, 3);
    assert.equal(before.options.filter(option => option === exercise.answer).length, 1);
    const expectedNext = step === exercises.length - 1 ? null : { ...state, step: step + 1 };
    let next;
    for (const [index, option] of before.options.entries()) {
      const chosen = Object.freeze(updatePractice(state, Action.Choose({ index })));
      assert.equal(chosen.answer, index);
      const after = practiceReading(chosen);
      assert.equal(after.correct, option === exercise.answer);
      assert.equal(after.outcome, exercise.answer);
      assert.ok(after.explanation.trim());
      assert.deepEqual(after.reading.project, { ...original, view: "schematic", ...exercise.change });
      checkLed(after.reading, exercise.amps, exercise.volts);
      assert.deepEqual(updatePractice(chosen, Action.Choose({ index: (index + 1) % 3 })), chosen);
      assert.deepEqual(practiceReading(updatePractice(chosen, Action.Retry())), before);
      assert.equal(updatePractice(chosen, Action.Exit()), null);
      next = updatePractice(chosen, Action.Next());
      assert.deepEqual(next, expectedNext);
    }
    state = next;
  }
  assert.deepEqual(defaults, original);
});

test("changing views and toggling the guide preserve the prediction and its result", () => {
  const start = startPractice("breadboard");
  assert.equal(practiceReading(start).reading.project.view, "breadboard");
  const index = practiceReading(start).options.indexOf(exercises[0].answer);
  const chosen = updatePractice(start, Action.Choose({ index }));
  const shown = updatePractice(chosen, Action.Guide());
  assert.deepEqual(shown, { ...chosen, guide: !chosen.guide });
  const switched = updatePractice(shown, Action.View({ view: "schematic" }));
  assert.deepEqual(switched, { ...shown, view: "schematic" });
  const result = practiceReading(switched);
  assert.equal(result.reading.project.view, "schematic");
  assert.equal(result.correct, true);
  checkLed(result.reading, 3 / 660, 2);
  const hidden = updatePractice(switched, Action.Guide());
  assert.deepEqual(updatePractice(hidden, Action.Retry()), { ...start, view: "schematic" });
});
