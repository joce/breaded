import assert from "node:assert/strict";
import test from "node:test";
import { defaults, evaluate, parseProject } from "../dist/lesson.js";
import { bands } from "../dist/diagrams.js";

test("an open LED loop distinguishes a floating node from a zero reading", () => {
  const { amps, volts, warnings } = evaluate({ ...defaults, closed: false });
  assert.deepEqual(volts, { "0": 0, p: 5 });
  assert.ok(Object.values(amps).every(current => current === 0));
  assert.ok(warnings.some(warning => warning.includes("Floating")));
});

test("every offered voltage, resistance and polarity agrees with the piecewise LED model", () => {
  for (let volts = 0; volts <= 12; volts += 0.5) {
    for (let ohms = 10; ohms <= 1000; ohms += 10) {
      for (const reversed of [false, true]) {
        const p = parseProject(JSON.stringify({ ...defaults, volts, ohms, reversed }));
        const { amps, lit, warnings } = evaluate(p);
        const expected = reversed ? 0 : Math.max(0, volts - 2) / ohms;
        assert.ok(Math.abs(amps.D1 - expected) < 1e-10);
        assert.equal(lit, expected > 0);
        assert.equal(warnings.length, Number(expected > 0.02));
      }
    }
  }
});

test("the resistor bands encode each available resistance", () => {
  for (let ohms = 10; ohms <= 1000; ohms += 10) {
    const [first, second, exponent] = bands(ohms);
    assert.equal((first * 10 + second) * 10 ** exponent, ohms);
  }
});
