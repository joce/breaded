import assert from "node:assert/strict";
import test from "node:test";
import { Schema } from "effect";
import { Device, inspect } from "../dist/circuit.js";
import { idle, playback, Screen } from "../dist/playback.js";
import { simulate } from "../dist/transient.js";

const ohms = 100;
const henries = 0.1;
const tau = henries / ohms;
const generator = (wave, hz = 1000) => ({ wave, hz, amplitude: 2 });

function loop(volts, drive, coil = false) {
  return {
    selection: null,
    parts: [
      { kind: "source", id: "V1", volts, ...(drive && { generator: drive }) },
      { kind: "resistor", id: "R1", ohms },
      ...(coil ? [{ kind: "inductor", id: "L1", henries }] : []),
    ],
    connections: {
      "V1.a": "in", "V1.b": "0", "R1.a": "in", "R1.b": coil ? "mid" : "0",
      ...(coil && { "L1.a": "mid", "L1.b": "0" }),
    },
  };
}

function near(actual, expected, tolerance = 1e-11) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    `expected ${expected} ± ${tolerance}, got ${actual}`);
}

for (const [wave, eighths] of [
  ["sine", [0, Math.SQRT1_2, 1, Math.SQRT1_2, 0, -Math.SQRT1_2, -1, -Math.SQRT1_2]],
  ["triangle", [0, 0.5, 1, 0.5, 0, -0.5, -1, -0.5]],
  ["square", [1, 1, 1, 1, -1, -1, -1, -1]],
]) {
  test(`${wave} generator drives a pure resistor with the selected offset, amplitude and period`, () => {
    const circuit = loop(-0.5, generator(wave, 440));
    const samples = simulate(circuit, 1 / (440 * 24), 240);
    for (let tick = 0; tick <= 240; tick += 3) {
      const expected = -0.5 + 2 * eighths[(tick / 3) % 8];
      near(samples[tick].volts.V1, expected);
      near(samples[tick].volts.R1, expected);
    }
  });
}

test("scope opens at 100 samples per cycle and rejects fewer than 20", () => {
  for (const hz of [0.1, 440, 1e6]) {
    const circuit = loop(1, generator("square", hz));
    const open = playback(circuit, idle, { _tag: "Open" });
    assert.equal(open.error, "");
    near(open.dt * hz, 1 / 100);
    const samples = simulate(circuit, 1 / (hz * 20), 1000);
    for (const { tick, volts } of samples) near(volts.V1, tick % 20 < 10 ? 3 : -1);
    assert.throws(() => simulate(circuit, 1 / (hz * 19), 1), /20 samples/);
  }
});

test("DC uses the generator offset and treats an inductor as a short", () => {
  const circuit = loop(-0.5, generator("square"), true);
  const { diagnostics, measurements } = inspect(circuit);
  assert.deepEqual(diagnostics, []);
  near(measurements.volts.in, -0.5);
  near(measurements.volts.mid, 0);
  near(measurements.amps.L1, -0.5 / ohms);
  near(measurements.amps.R1, -0.5 / ohms);
  near(measurements.amps.V1, 0.5 / ohms);
});

test("RL step follows the analytical exponential, with signed current and voltage", () => {
  const circuit = loop(5, undefined, true);
  // Reverse the inductor, leaving R1 aligned with the current from the supply.
  Object.assign(circuit.connections, { "L1.a": "0", "L1.b": "mid" });
  for (const [perTau, limit] of [[25, 0.008], [100, 0.002]]) {
    const samples = simulate(circuit, tau / perTau, 5 * perTau);
    assert.equal(samples.length, 5 * perTau + 1);
    near(samples[0].amps.L1, 0);
    for (const { time, volts, amps } of samples) {
      const fraction = 1 - Math.exp(-time / tau);
      near(amps.L1, -5 / ohms * fraction, 5 / ohms * limit);
      near(volts.R1, -ohms * amps.L1);
      near(volts.L1, volts.R1 - 5);
    }
  }
});

test("sine-driven RL current matches the sinusoid plus its startup transient", () => {
  const hz = 100;
  const w = 2 * Math.PI * hz;
  const x = w * tau;
  const samples = simulate(loop(0, generator("sine", hz), true), tau / 100, 2000);
  for (const { time, amps } of samples) {
    const response = (Math.sin(w * time) - x * Math.cos(w * time) + x * Math.exp(-time / tau)) / (1 + x * x);
    near(amps.L1, 2 / ohms * response, 2 / ohms * 0.002);
  }
});

test("square edges preserve the inductor current and a serialized pause resumes exactly", () => {
  const circuit = loop(0, generator("square"), true);
  const dt = 1e-5;
  const full = simulate(circuit, dt, 300);
  for (let tick = 1; tick <= 300; tick++) {
    const { amps, volts } = full[tick];
    const previous = full[tick - 1];
    // Integrate under the old drive up to the edge. Only then can the voltage jump.
    near(henries * (amps.L1 - previous.amps.L1) / dt, previous.volts.V1 - volts.R1);
    near(volts.R1, ohms * amps.L1);
    near(volts.V1, tick % 100 < 50 ? 2 : -2);
    near(volts.L1, volts.V1 - volts.R1);
  }
  let screen = playback(circuit, idle, { _tag: "Open" });
  for (const tick of [49, 50, 51, 99, 100, 200, 300]) {
    screen = playback(circuit, screen, { _tag: "Run" });
    screen = playback(circuit, screen, { _tag: "Frame", ms: (tick - screen.samples.at(-1).tick) * 5 });
    screen = playback(circuit, screen, { _tag: "Run" });
    screen = Schema.decodeUnknownSync(Screen)(JSON.parse(JSON.stringify(screen)));
    assert.equal(screen.samples.at(-1).tick, tick);
  }
  assert.deepEqual(screen.samples, full);
  for (const amps of [undefined, {}, { L1: NaN }]) {
    assert.throws(() => simulate(circuit, dt, 1, { ...full[50], amps }), /previous sample/i);
  }
});

test("the device schema and simulator both reject invalid generators and coils", () => {
  const good = loop(-2, generator("sine"), true);
  const [source, , coil] = good.parts;
  const invalid = [
    { ...source, pulse: { period: 0.001, duty: 0.5, low: -2 } },
    ...[{ wave: "sawtooth" }, { amplitude: 0 }, { amplitude: 999 }, { amplitude: NaN },
      { hz: 0.09 }, { hz: 1e6 + 1 }, { hz: Infinity }]
      .map(fields => ({ ...source, generator: { ...source.generator, ...fields } })),
    ...[0, 1e-10, 101, NaN].map(value => ({ ...coil, henries: value })),
  ];
  for (const invalidPart of invalid) {
    assert.equal(Schema.is(Device)(invalidPart), false);
    const parts = good.parts.map(part => part.id === invalidPart.id ? invalidPart : part);
    assert.throws(() => simulate({ ...good, parts }, 1e-8, 1), /generator|inductance/i);
  }
});
