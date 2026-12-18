import assert from "node:assert/strict";
import test from "node:test";
import { frequencyResponse } from "../dist/ac.js";
import { frequencyLabels } from "../dist/frequency-labels.js";

function sweep(start, stop) {
  const circuit = {
    parts: [{ kind: "source", id: "V1", volts: 1 }, { kind: "resistor", id: "R1", ohms: 1000 }],
    connections: { "V1.a": "in", "V1.b": "gnd", "R1.a": "in", "R1.b": "gnd" },
    selection: null,
  };
  return frequencyResponse(circuit, "R1", start, stop, 161).points.map(p => p.hz);
}

function readHz(label) {
  const match = /^([\d.eE+-]+)\s*(Hz|kHz|MHz)$/.exec(label);
  assert.ok(match, `Expected a frequency with its unit, got ${label}`);
  return Number(match[1]) * { Hz: 1, kHz: 1e3, MHz: 1e6 }[match[2]];
}

for (const [start, stop] of [[1591.56, 1591.64], [100000, 100001], [1234.56789, 1234.56989], [0.1, 1e6]]) {
  test(`AC cursor labels distinguish every sample from ${start} to ${stop} Hz`, () => {
    const samples = sweep(start, stop);
    const labels = frequencyLabels(samples);
    assert.equal(labels?.length, 161);
    const shown = labels.map(readHz);
    assert.equal(new Set(shown).size, 161);
    assert.ok(Math.abs(shown[0] - start) <= start * 1e-12);
    assert.ok(Math.abs(shown.at(-1) - stop) <= stop * 1e-12);
    for (let i = 1; i < samples.length - 1; i++) {
      const hz = samples[i];
      const gap = Math.min(hz - samples[i - 1], samples[i + 1] - hz);
      assert.ok(Math.abs(shown[i] - hz) < gap / 2, `Sample ${i} at ${hz} Hz reads ${labels[i]}`);
    }
  });
}

test("AC labels reject a sweep with two numerically identical samples", () => {
  const samples = sweep(10, 100000);
  samples[80] = samples[79];
  assert.equal(frequencyLabels(samples), undefined);
  assert.equal(frequencyLabels(sweep(100000, 100000.00001)), undefined);
});
