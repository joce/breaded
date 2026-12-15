import assert from "node:assert/strict";
import test from "node:test";
import { solve } from "../dist/dc.js";

function near(actual, expected) {
  assert.ok(
    Number.isFinite(actual) && Math.abs(actual - expected) < 1e-9,
    `expected ${expected}, got ${actual}`,
  );
}

const source = { kind: "source", id: "V1", a: "p", b: "0", volts: 5 };
const link = { kind: "switch", id: "S1", a: "p", b: "s", closed: true };
const led = { kind: "led", id: "D1", a: "a", b: "0", drop: 2 };
const resistor = (id, a, b, ohms) => ({ kind: "resistor", id, a, b, ohms });
const limit = resistor("R1", "s", "a", 330);

test("a closed LED loop drops 3 V across the resistor and 2 V across the LED", () => {
  const { volts, amps, warnings } = solve([source, link, limit, led]);
  near(volts["0"], 0);
  near(volts.p, 5);
  near(volts.s, 5);
  near(volts.a, 2);
  const current = (5 - 2) / 330;
  near(amps.V1, -current);
  near(amps.S1, current);
  near(amps.R1, current);
  near(amps.D1, current);
  assert.equal(warnings.length, 0);
});

test("an open switch breaks the loop while the grounded side stays at zero", () => {
  const { volts, amps } = solve([
    source, { ...link, closed: false }, resistor("R1", "s", "0", 330),
  ]);
  near(volts.p, 5);
  near(volts.s, 0);
  near(amps.S1, 0);
  near(amps.R1, 0);
  near(amps.V1, 0);
});

test("a reversed LED or insufficient supply leaves the full supply at the resistor output", () => {
  for (const [voltsIn, diode] of [
    [5, { ...led, a: "0", b: "a" }],
    [1.5, led],
  ]) {
    const { volts, amps } = solve([{ ...source, volts: voltsIn }, link, limit, diode]);
    near(volts.a, voltsIn);
    near(amps.D1, 0);
    near(amps.R1, 0);
    near(amps.V1, 0);
  }
});

test("the LED warning starts above 20 mA and does not clamp simulated current", () => {
  const run = (ohms) => solve([source, link, { ...limit, ohms }, led]);
  assert.equal(run(150).warnings.length, 0);
  const overload = run(100);
  near(overload.amps.D1, 0.03);
  assert.ok(overload.warnings.length > 0);
});

test("a disconnected resistor has no reference voltage and does not load the supply", () => {
  const { volts, amps, warnings } = solve([
    source, resistor("R1", "p", "0", 1000), resistor("R2", "x", "y", 500),
  ]);
  near(amps.V1, -0.005);
  assert.ok(!Object.hasOwn(volts, "x") && !Object.hasOwn(volts, "y"));
  assert.ok(warnings.length > 0);
});

test("an unbalanced bridge drives current against the bridge resistor's orientation", () => {
  const parts = [
    { ...source, volts: 12 },
    resistor("R1", "p", "x", 1000),
    resistor("R2", "x", "0", 1000),
    resistor("R3", "p", "y", 1000),
    resistor("R4", "y", "0", 3000),
    resistor("R5", "x", "y", 2000),
  ];
  // With R5 removed, the two dividers give 6 V and 9 V. Their equivalent
  // resistances are 500 and 750 ohms respectively, in series with R5.
  const fromY = (9 - 6) / (750 + 2000 + 500);
  const x = 6 + 500 * fromY;
  const y = 9 - 750 * fromY;
  for (const circuit of [parts, parts.toReversed()]) {
    const { volts, amps } = solve(circuit);
    near(volts.x, x);
    near(volts.y, y);
    near(amps.R5, -fromY);
    near(amps.V1, -((12 - x) / 1000 + (12 - y) / 1000));
  }
});

test("invalid resistance, duplicate designators and a short across the supply are rejected", () => {
  for (const ohms of [0, -1, NaN, Infinity]) {
    assert.throws(() => solve([source, resistor("R1", "p", "0", ohms)]), Error);
  }
  assert.throws(() => solve([source, link, limit, led, { ...limit }]), Error);
  assert.throws(() => solve([source, { ...link, b: "0" }]), Error);
});
