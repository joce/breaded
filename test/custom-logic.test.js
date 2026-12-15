import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { checkPlaceable, compileChip } from "../dist/combinational.js";
import { emptyLibrary } from "../dist/library.js";
import { parseFile } from "../dist/portable.js";

const pin = (number, name, role) => ({ number, name, role });
const gate = (op, output, ...inputs) => ({ op, output, inputs });
const network = (...gates) => ({ kind: "gates", gates });
const table = (...pairs) => ({ kind: "table", rows: pairs.map(([inputs, outputs]) => ({ inputs, outputs })) });

test("the example XOR and a gate network agree for every combination of 0, 1, X and Z", async () => {
  const text = await readFile(new URL("../examples/xor.breaded.json", import.meta.url), "utf8");
  const [chip] = parseFile(text, emptyLibrary()).chips;
  const truth = compileChip(chip);
  const gates = compileChip({ ...chip, id: "GateXOR", model: network(
    gate("and", "Y", "either", "notBoth"),
    gate("nand", "notBoth", "A", "B"),
    gate("or", "either", "A", "B"),
  ) });
  const binary = { "00": "0", "01": "1", "10": "1", "11": "0" };
  for (const a of "01XZ") for (const b of "01XZ") {
    assert.deepEqual(truth.evaluate([a, b]), [binary[a + b] ?? "X"], a + b);
    assert.deepEqual(gates.evaluate([a, b]), truth.evaluate([a, b]), a + b);
  }
});

// Both signal name order and declaration order differ from numeric pin order.
const pins = [
  pin(10, "Equal", "output"), pin(11, "B", "input"), pin(6, "VDD", "power"),
  pin(3, "Y", "output"), pin(2, "Left", "input"), pin(4, "VSS", "ground"),
];
const chip = { id: "Compare", name: "One-bit comparator", pins,
  model: table(["11", "01"], ["10", "10"], ["00", "01"], ["01", "00"]) };

test("a comparator orders bits by physical pin and resolves uncertainty separately per output", () => {
  const gates = network(
    gate("and", "Y", "Left", "notB"), gate("not", "notB", "B"), gate("xnor", "Equal", "Left", "B"),
  );
  for (const model of [chip.model, gates]) {
    const compiled = compileChip({ ...chip, model });
    assert.deepEqual(compiled.inputs, [2, 11]);
    assert.deepEqual(compiled.outputs, [3, 10]);
    for (const [input, expected] of [
      ["00", "01"], ["01", "00"], ["10", "10"], ["11", "01"],
      ["X1", "0X"], ["0Z", "0X"], ["1Z", "XX"], ["ZX", "XX"],
    ]) assert.deepEqual(compiled.evaluate([...input]), [...expected], model.kind + " " + input);
  }
});

test("all uses of an unknown input share its value in each binary completion", () => {
  const model = network(
    gate("xor", "Y", "Left", "Left"), gate("nor", "neither", "B", "inverse"),
    gate("not", "Equal", "neither"), gate("not", "inverse", "B"),
  );
  const compiled = compileChip({ ...chip, model });
  assert.deepEqual(compiled.evaluate(["X", "Z"]), ["0", "1"]);
});

test("placement rejects invalid maps, incomplete tables, unpaired supplies and internal cycles", () => {
  for (const changed of [
    pins.map(p => p.name === "B" ? { ...p, name: "Left" } : p),
    pins.map(p => p.name === "B" ? { ...p, number: 2 } : p),
    pins.filter(p => p.role !== "power"), pins.filter(p => p.role !== "ground"),
    [...pins, pin(12, "P", "power")], [...pins, pin(12, "G", "ground")],
  ]) assert.throws(() => checkPlaceable({ ...chip, pins: changed }));
  assert.throws(() => checkPlaceable({ ...chip, model: table(["00", "00"]) }), /incomplete/i);
  const cycle = network(gate("not", "Y", "Left"), gate("not", "Equal", "B"),
    gate("not", "u", "v"), gate("not", "v", "u"));
  assert.throws(() => checkPlaceable({ ...chip, model: cycle }), /cycle/i);
});

test("the maximum pin, input count and gate count are inclusive and checked independently", () => {
  function chain(inputs, count, last) {
    const pins = Array.from({ length: inputs }, (_, i) => pin(i + 1, "A" + i, "input"));
    const gates = Array.from({ length: count }, (_, i) =>
      gate("not", i === count - 1 ? "Y" : "g" + i, i ? "g" + (i - 1) : "A0"));
    return { ...chip, pins: [...pins, pin(last, "Y", "output")], model: network(...gates) };
  }
  const limit = compileChip(chain(10, 256, 60));
  assert.deepEqual(limit.evaluate([..."1000000000"]), ["1"]);
  for (const invalid of [chain(11, 1, 60), chain(1, 257, 60), chain(1, 1, 61)]) {
    assert.throws(() => checkPlaceable(invalid));
  }
});
