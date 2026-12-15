import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { edit, emptyCircuit, inspect } from "../dist/circuit.js";
import { logicTrace } from "../dist/digital.js";

const apply = (circuit, ...commands) => Effect.runSync(edit(circuit, commands));
const place = part => ({ _tag: "Place", part });
const wire = (pin, net) => ({ _tag: "Wire", pin, net });
const disconnect = pin => ({ _tag: "Disconnect", pin });
const chip = (id, chip) => place({ id, kind: "ic", chip });
const resistor = (id, ohms = 330) => ({ id, kind: "resistor", ohms });
const supply = [
  place({ id: "V", kind: "source", volts: 5 }), wire("V.a", "plus"), wire("V.b", "ground"),
];
const at = (trace, time) => trace.frames.findLast(f => f.time <= time);
const bits = frame => [6, 7, 8, 9].map(n => frame.pins["N." + n]).join("");

// Conventional seven-segment bitmaps, least significant bit at the top
// horizontal bar, then clockwise around the perimeter, then the middle.
const masks = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];
const letters = [..."abcdefg"];
const contacts = [7, 6, 4, 2, 1, 9, 10];
const common = type => type === "CC" ? "ground" : "plus";

function decimal(type = "CC", decoder = type) {
  // Starts high. Falling edges occur at 50 + 100n ns, rising edges at
  // 100 + 100n ns. The first high level at power-up is not an edge.
  const commands = [
    ...supply, place({ id: "Clock", kind: "source", volts: 5, pulse: { low: 0, period: 1e-7, duty: 0.5 } }),
    wire("Clock.a", "clk"), wire("Clock.b", "ground"),
    chip("N", "BCD10"), wire("N.1", "clk"), wire("N.2", "ground"), wire("N.3", "plus"),
    wire("N.5", "ground"), wire("N.10", "plus"),
    chip("Decode", "BCD-" + decoder), wire("Decode.8", "ground"), wire("Decode.16", "plus"),
    chip("D", "SEG7-" + type), wire(type === "CC" ? "D.3" : "D.8", common(type)),
  ];
  for (let bit = 0; bit < 4; bit++) {
    commands.push(wire("N." + (9 - bit), "bit" + bit), wire("Decode." + (1 + bit), "bit" + bit));
  }
  letters.forEach((bar, i) => {
    commands.push(place(resistor("R" + bar)), wire("Decode." + (15 - i), "out" + bar),
      wire("R" + bar + ".a", "out" + bar), wire("R" + bar + ".b", bar), wire("D." + contacts[i], bar));
  });
  return apply(emptyCircuit(), ...commands);
}

for (const type of ["CC", "CA"]) {
  test(type + " counts 0 to 9 and rolls over with the right BCD bits, polarity and seven physical bars", () => {
    const circuit = decimal(type);
    const trace = logicTrace(circuit, 1120);
    assert.deepEqual(trace.diagnostics, []);
    assert.deepEqual(inspect(circuit).diagnostics, []);
    for (let tick = 0; tick <= 11; tick++) {
      const digit = tick % 10;
      const f = at(trace, 100 * tick + 20);
      const lit = letters.filter((_, i) => masks[digit] & (1 << i)).join("");
      assert.equal(bits(f), digit.toString(2).padStart(4, "0"), "BCD at tick " + tick);
      assert.equal(f.pins["N.4"], tick === 10 ? "1" : "0", "carry at tick " + tick);
      assert.equal(f.displays.D.lit, lit, "bars at tick " + tick);
      assert.equal(f.displays.D.digit, digit, "digit at tick " + tick);
      letters.forEach((bar, i) => {
        const high = lit.includes(bar) === (type === "CC");
        assert.equal(f.pins["Decode." + (15 - i)], high ? "1" : "0", "decoder " + digit + bar);
      });
    }
    assert.equal(bits(at(trace, 109)), "0000");
    assert.equal(bits(at(trace, 110)), "0001");
    assert.equal(at(trace, 119).displays.D.digit, 0);
    assert.equal(at(trace, 120).displays.D.digit, 1);
    assert.deepEqual(logicTrace(circuit, 1120), trace);
  });

  test(type + " decimal point responds independently and needs the right common and series resistance", () => {
    const circuit = apply(decimal(type), place(resistor("Rp")),
      wire("Rp.a", type === "CC" ? "plus" : "ground"), wire("Rp.b", "point"), wire("D.5", "point"));
    const lit = inspect(circuit);
    assert.deepEqual(lit.diagnostics, []);
    assert.equal(lit.logic.displays.D.lit, "abcdefp");
    // R.a faces the driver, so the sign reverses when it sinks current.
    const expected = (type === "CC" ? 1 : -1) * (5 - 2) / 330;
    for (const bar of "abcdefp") {
      assert.ok(Math.abs(lit.measurements.amps["R" + bar] - expected) < 1e-12, "current in " + bar);
    }
    assert.ok(Math.abs(lit.measurements.amps.Rg) < 1e-12);
    const commonPin = type === "CC" ? "D.3" : "D.8";
    const wrongRail = apply(circuit, disconnect(commonPin), wire(commonPin, type === "CC" ? "plus" : "ground"));
    assert.ok(inspect(wrongRail).diagnostics.some(d => /common|anode|cathode/i.test(d.message)));
    const short = apply(circuit, { _tag: "Remove", id: "Rp" }, disconnect("D.5"),
      wire("D.5", type === "CC" ? "plus" : "ground"));
    assert.ok(inspect(short).diagnostics.some(d => /resist|limit|Ω/i.test(d.message)));
    const set = ohms => inspect(apply(circuit, { _tag: "Configure", part: resistor("Rp", ohms) }));
    // (5 V − 2 V) / 300 Ω = 10 mA exactly.
    assert.deepEqual(set(300).diagnostics, []);
    assert.ok(set(299).diagnostics.some(d => d.code === "Overcurrent"));
  });
}

test("a mismatched decoder or a resistor shared between bars gets wiring guidance", () => {
  const reversed = inspect(decimal("CC", "CA"));
  assert.ok(reversed.diagnostics.some(d => /polarity|BCD-CC/i.test(d.message)));
  const shared = apply(decimal(), { _tag: "Remove", id: "Rb" }, disconnect("D.6"), wire("D.6", "a"));
  assert.ok(inspect(shared).diagnostics.some(d => /resist|limit|Ω/i.test(d.message)));
});

test("asserting RESET between clock edges clears the running count and holds it until released", () => {
  // RESET rises at 345 ns and falls at 575 ns. The next clock rise is 600 ns.
  const circuit = apply(decimal(), disconnect("N.2"), wire("N.2", "reset"),
    place({ id: "Reset", kind: "source", volts: 0, pulse: { low: 5, period: 575e-9, duty: 0.6 } }),
    wire("Reset.a", "reset"), wire("Reset.b", "ground"));
  const trace = logicTrace(circuit, 620);
  assert.deepEqual(trace.diagnostics, []);
  assert.equal(bits(at(trace, 354)), "0011");
  assert.equal(bits(at(trace, 355)), "0000");
  assert.deepEqual([320, 364, 365, 420, 520, 599, 620].map(t => at(trace, t).displays.D.digit),
    [3, 3, 0, 0, 0, 0, 1]);
  const disabled = apply(decimal(), disconnect("N.3"), wire("N.3", "ground"));
  assert.equal(at(logicTrace(disabled, 920), 920).displays.D.digit, 0);
});

test("swapped decoder inputs, swapped bars and an open segment affect only the wired path", () => {
  const normal = decimal();
  const crossedBits = apply(normal, disconnect("Decode.1"), disconnect("Decode.2"),
    wire("Decode.1", "bit1"), wire("Decode.2", "bit0"));
  const frame = at(logicTrace(crossedBits, 120), 120);
  assert.equal(bits(frame), "0001");
  assert.equal(frame.displays.D.digit, 2);
  const crossedBars = apply(normal, disconnect("D.6"), disconnect("D.10"), wire("D.6", "g"), wire("D.10", "b"));
  const swapped = at(logicTrace(crossedBars, 120), 120);
  assert.equal(swapped.displays.D.lit, "cg");
  assert.equal(swapped.displays.D.digit, null);
  const missing = apply(normal, disconnect("D.10"));
  const eight = at(logicTrace(missing, 820), 820);
  assert.equal(bits(eight), "1000");
  assert.equal(eight.displays.D.lit, "abcdef");
  assert.equal(eight.displays.D.digit, 0);
});
