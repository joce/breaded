import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Result } from "effect";
import { edit, emptyCircuit, inspect, pinsOf } from "../dist/circuit.js";
import { logicTrace } from "../dist/digital.js";

const chip = { kind: "ic", id: "U1", chip: "74LS00" };
const place = part => ({ _tag: "Place", part });
const wire = (pin, net) => ({ _tag: "Wire", pin, net });
const apply = (circuit, ...commands) => Effect.runSync(edit(circuit, commands));
const source = (id, volts, pulse) => ({ kind: "source", id, volts, ...(pulse && { pulse }) });

// TI SDLS025D §5, 14-pin DIP. Default all inputs high and leave unused outputs open.
function powered(overrides = {}, volts = 5) {
  const nets = {
    1: "vcc", 2: "vcc", 4: "vcc", 5: "vcc", 7: "ref", 9: "vcc", 10: "vcc",
    12: "vcc", 13: "vcc", 14: "vcc", ...overrides,
  };
  return apply(emptyCircuit(),
    place(chip), place(source("V1", volts)), wire("V1.a", "vcc"), wire("V1.b", "ref"),
    ...Object.entries(nets).map(([number, net]) => wire("U1." + number, net)),
  );
}

test("circuit edits address exactly fourteen numeric pins and clean up all connections on removal", () => {
  const circuit = powered({ 3: "a", 6: "b", 8: "c", 11: "d" });
  assert.deepEqual(pinsOf(chip), Array.from({ length: 14 }, (_, i) => "U1." + (i + 1)));
  for (const pin of ["U1.0", "U1.01", "U1.15", "U1.a", "V1.1"]) {
    assert.ok(Result.isFailure(Effect.runSync(Effect.result(edit(circuit, [wire(pin, "bad")])))), pin);
  }
  const removed = apply(circuit, { _tag: "Remove", id: "U1" });
  assert.deepEqual(removed.connections, { "V1.a": "vcc", "V1.b": "ref" });
});

test("each pair of physical 74LS00 inputs controls only its own NAND output", () => {
  const outputs = ["U1.3", "U1.6", "U1.8", "U1.11"];
  for (const [i, [a, b]] of [[1, 2], [4, 5], [10, 9], [13, 12]].entries()) {
    for (const [left, right, expected] of [
      ["ref", "ref", "1"], ["ref", "vcc", "1"], ["vcc", "ref", "1"], ["vcc", "vcc", "0"],
    ]) {
      const { logic, diagnostics } = inspect(powered({ [a]: left, [b]: right }));
      assert.deepEqual(diagnostics, []);
      assert.deepEqual(outputs.map(pin => logic.pins[pin]), outputs.map((_, j) => i === j ? expected : "0"));
    }
  }
});

test("pins 14 and 7 require a supply in the inclusive 4.75–5.25 V range", () => {
  for (const volts of [4.75, 5.25]) {
    const { logic, diagnostics } = inspect(powered({}, volts));
    assert.deepEqual(diagnostics, []);
    assert.equal(logic.pins["U1.3"], "0");
  }
  for (const circuit of [
    powered({}, 4.749), powered({}, 5.251), powered({ 7: "vcc", 14: "ref" }),
    apply(powered(), { _tag: "Disconnect", pin: "U1.7" }),
    apply(powered(), { _tag: "Disconnect", pin: "U1.14" }),
  ]) {
    const { logic, diagnostics } = inspect(circuit);
    assert.ok(diagnostics.some(d => d.code === "MissingPower" && d.message.includes("U1")));
    assert.equal(logic.pins["U1.3"], "Z");
  }
});

function driven(volts, pulse) {
  return apply(powered({ 1: "in" }), place(source("V2", volts, pulse)),
    wire("V2.a", "in"), wire("V2.b", "ref"));
}

test("TTL input thresholds include 0.8 V and 2 V and expose the undefined band", () => {
  for (const [volts, input, output] of [
    [0.8, "0", "1"], [0.801, "X", "X"], [1.999, "X", "X"], [2, "1", "0"],
  ]) {
    const { logic, diagnostics } = inspect(driven(volts));
    assert.equal(logic.pins["U1.1"], input);
    assert.equal(logic.pins["U1.3"], output);
    if (input === "X") assert.ok(diagnostics.some(d => d.code === "Indeterminate" && d.pin === "U1.1"));
    else assert.deepEqual(diagnostics, []);
  }
});

test("roundoff from a resistive divider does not push an exact TTL threshold into the undefined band", () => {
  for (const [top, bottom, volts, level] of [[4200, 800, 0.8, "0"], [2700, 1800, 2, "1"]]) {
    const circuit = apply(powered({ 1: "tap" }),
      place({ kind: "resistor", id: "R1", ohms: top }), wire("R1.a", "vcc"), wire("R1.b", "tap"),
      place({ kind: "resistor", id: "R2", ohms: bottom }), wire("R2.a", "tap"), wire("R2.b", "ref"),
    );
    const { logic, diagnostics, measurements } = inspect(circuit);
    assert.ok(Math.abs(measurements.volts.tap - volts) < 1e-12);
    assert.equal(logic.pins["U1.1"], level);
    assert.deepEqual(diagnostics, []);
  }
});

test("an open input and a wire with no driver both float, affecting only their gate", () => {
  for (const circuit of [apply(powered(), { _tag: "Disconnect", pin: "U1.1" }), powered({ 1: "open" })]) {
    const { logic, diagnostics } = inspect(circuit);
    assert.ok(diagnostics.some(d => d.code === "FloatingInput" && d.message.includes("U1.1")));
    assert.equal(logic.pins["U1.1"], "Z");
    assert.equal(logic.pins["U1.3"], "X");
    assert.equal(logic.pins["U1.6"], "0");
  }
});

test("a third gate sees an unknown input when two outputs oppose each other", () => {
  const { logic, diagnostics } = inspect(powered({ 3: "bus", 4: "ref", 6: "bus", 9: "bus" }));
  assert.ok(diagnostics.some(d => d.code === "Contention" && d.net === "bus"));
  assert.equal(logic.pins["U1.9"], "X");
  assert.equal(logic.pins["U1.8"], "X");
});

test("inspection diagnoses an inverting feedback loop on the physical chip", () => {
  const { logic, diagnostics } = inspect(powered({ 1: "loop", 3: "loop" }));
  assert.ok(diagnostics.some(d => d.code === "Unstable" && d.net === "loop"));
  assert.equal(logic.pins["U1.3"], "X");
});

test("a pulse specified in seconds produces 9 ns rising and 10 ns falling delays at pin 3", () => {
  // TI SDLS025D §6.9 typical propagation delays, with NAND input 2 held high.
  const circuit = driven(5, { low: 0, period: 100e-9, duty: 0.3 });
  const { frames } = logicTrace(circuit, 110);
  assert.deepEqual(frames.map(({ time, pins }) => [time, pins["U1.1"], pins["U1.3"]]), [
    [0, "1", "X"], [10, "1", "0"], [30, "0", "0"], [39, "0", "1"],
    [100, "1", "1"], [110, "1", "0"],
  ]);
});

test("two gates on one package retain an unknown bit until the first active-low latch pulse", () => {
  const circuit = apply(powered({ 1: "set", 2: "qb", 3: "q", 4: "reset", 5: "q", 6: "qb" }),
    place(source("S", 5, { low: 0, period: 200e-9, duty: 0.5 })), wire("S.a", "set"), wire("S.b", "ref"),
    place(source("R", 5, { low: 0, period: 260e-9, duty: 230 / 260 })), wire("R.a", "reset"), wire("R.b", "ref"),
  );
  const { frames, diagnostics } = logicTrace(circuit, 299);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(frames.map(({ time, pins }) => [time, pins["U1.3"] + pins["U1.6"]]), [
    [0, "XX"], [10, "XX"],
    [100, "XX"], [109, "1X"], [119, "10"], [200, "10"],
    [230, "10"], [239, "11"], [249, "01"], [260, "01"],
  ]);
});
