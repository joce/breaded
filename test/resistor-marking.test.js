import assert from "node:assert/strict";
import test from "node:test";
import { resistorMarking } from "../dist/component-labels.js";

const nominal = { id: "R1", kind: "resistor", ohms: 330 };

test("signed resistor deviation leaves the nominal gold band range unchanged", () => {
  const { range, outside } = resistorMarking(nominal);
  assert.equal(outside, false);
  assert.match(range, /gold/i);
  assert.match(range, /±5%/);
  assert.match(range, /313\.5.*346\.5 Ω/);
  for (const [deviation, sign] of [[0.1, /\+10%/], [-0.1, /[-−]10%/]]) {
    const marking = resistorMarking({ ...nominal, deviation });
    assert.match(marking.summary, sign);
    assert.equal(marking.range, range);
    assert.equal(marking.outside, true);
  }
  for (const deviation of [-0.05, 0.05]) {
    assert.equal(resistorMarking({ ...nominal, deviation }).outside, false);
  }
  assert.match(resistorMarking({ ...nominal, deviation: 0.0500000001 }).summary, /5\.00000001%/);
});

test("only resistances that fit four bands get a gold tolerance range", () => {
  assert.match(resistorMarking({ ...nominal, ohms: 4.7 }).range, /gold/i);
  const marking = resistorMarking({ ...nominal, ohms: 331, deviation: 0.1 });
  assert.match(marking.summary, /\+10%/);
  assert.doesNotMatch(marking.range, /±5%/);
  assert.equal(marking.outside, false);
});
