import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Result } from "effect";
import { edit, emptyCircuit, inspect } from "../dist/circuit.js";

const place = part => ({ _tag: "Place", part });
const wire = (pin, net) => ({ _tag: "Wire", pin, net });
const resistance = ohms => ({ id: "R1", kind: "resistor", ohms });
const apply = (circuit, ...commands) => Effect.runSync(edit(circuit, commands));

function firstLight() {
  return apply(emptyCircuit(),
    place({ id: "V1", kind: "source", volts: 5 }),
    place({ id: "S1", kind: "switch", closed: true }),
    place(resistance(330)),
    place({ id: "D1", kind: "led", drop: 2 }),
    wire("V1.a", "p"), wire("V1.b", "0"),
    wire("S1.a", "p"), wire("S1.b", "s"),
    wire("R1.a", "s"), wire("R1.b", "a"),
    wire("D1.a", "a"), wire("D1.b", "0"),
    { _tag: "Select", id: "R1" },
  );
}

test("building First light from commands gives the expected named nets and signed currents", () => {
  const report = inspect(firstLight());
  assert.equal(report.selection, "R1");
  assert.deepEqual(report.diagnostics, []);
  const { volts, amps } = report.measurements;
  const expected = (5 - 2) / 330;
  for (const [net, value] of Object.entries({ p: 5, s: 5, a: 2, "0": 0 })) {
    assert.ok(Math.abs(volts[net] - value) < 1e-9, net);
  }
  for (const id of ["S1", "R1", "D1"]) {
    assert.ok(Math.abs(amps[id] - expected) < 1e-9, id);
  }
  assert.ok(Math.abs(amps.V1 + expected) < 1e-9);
});

test("configuration preserves wiring, reports overload and leaves the previous circuit intact", () => {
  const circuit = firstLight();
  const before = inspect(circuit);
  const changed = apply(circuit, { _tag: "Configure", part: resistance(100) });
  const report = inspect(changed);
  assert.equal(report.selection, "R1");
  assert.ok(Math.abs(report.measurements.amps.D1 - 0.03) < 1e-9);
  assert.ok(report.diagnostics.some(d => d.code && d.message.includes("D1")));
  assert.deepEqual(inspect(circuit), before);
});

test("disconnecting a pin invalidates measurements until repaired", () => {
  const circuit = firstLight();
  const broken = apply(circuit, { _tag: "Disconnect", pin: "D1.a" });
  const report = inspect(broken);
  assert.equal(report.measurements, null);
  assert.ok(report.diagnostics.some(d => d.code && d.message.includes("D1")));
  assert.deepEqual(inspect(apply(broken, wire("D1.a", "a"))), inspect(circuit));
});

test("removing the selected part frees its ID and both pin bindings", () => {
  const circuit = firstLight();
  const removed = apply(circuit, { _tag: "Remove", id: "R1" });
  assert.equal(inspect(removed).selection, null);
  const replaced = apply(removed, place(resistance(330)));
  assert.equal(inspect(replaced).measurements, null);
  const repaired = apply(replaced, wire("R1.b", "a"), wire("R1.a", "s"));
  const deselected = apply(circuit, { _tag: "Select", id: null });
  assert.deepEqual(inspect(repaired), inspect(deselected));
});

test("invalid commands fail through Effect and roll back earlier edits in the batch", () => {
  const circuit = firstLight();
  const original = JSON.stringify(circuit);
  const invalid = [
    place(resistance(470)),
    { _tag: "Configure", part: resistance(-10) },
    { _tag: "Configure", part: { ...resistance(100), volts: 1 } },
    { _tag: "Configure", part: { id: "R1", kind: "switch", closed: false } },
    { _tag: "Select", id: "R2" },
    { _tag: "Remove", id: "R2" },
    { _tag: "Disconnect", pin: "R1.c" },
    wire("R2.a", "p"),
    wire("V1.a", "s"),
  ];
  for (const command of invalid) {
    const batch = [{ _tag: "Select", id: "V1" }, { _tag: "Disconnect", pin: "S1.b" }, command];
    const result = Effect.runSync(Effect.result(edit(circuit, batch)));
    assert.ok(Result.isFailure(result), JSON.stringify(command));
    assert.equal(JSON.stringify(circuit), original);
  }
});
