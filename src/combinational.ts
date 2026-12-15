import { checkLibrary, emptyLibrary, type Chip } from "./library.js";
import type { Level } from "./logic.js";

// Libraries can store larger definitions than the simulator can place.
export function checkPlaceable(chip: Chip): void {
  checkLibrary({ ...emptyLibrary(), chips: [chip] });
  const { id, pins, model } = chip;
  const outside = pins.find(pin => pin.number > 60);
  if (outside) throw new Error(`${id} uses pin ${outside.number}. Use package pin numbers from 1 to 60.`);
  if (model.kind === "network") return;
  if (pins.filter(pin => pin.role === "input").length > 10) {
    throw new Error(`${id} exceeds the limit of 10 input pins.`);
  }
  if (model.kind === "gates" && model.gates.length > 256) {
    throw new Error(`${id} exceeds the limit of 256 gates.`);
  }
  const power = pins.filter(pin => pin.role === "power").length;
  const ground = pins.filter(pin => pin.role === "ground").length;
  if (power !== ground || power > 1) {
    throw new Error(`${id} needs one power pin and one ground pin, or neither.`);
  }
}

type Pin = Chip["pins"][number];
type Network = Extract<Chip["model"], { kind: "gates" }>;
const operations: Record<Network["gates"][number]["op"], (a: bigint, b: bigint) => bigint> = {
  and: (a, b) => a & b,
  or: (a, b) => a | b,
  xor: (a, b) => a ^ b,
  nand: (a, b) => ~(a & b),
  nor: (a, b) => ~(a | b),
  xnor: (a, b) => ~(a ^ b),
  not: a => ~a,
};

// Each bit of a signal is its value for one binary input combination.
// With A and B, bits 0..3 represent 00, 01, 10, 11. A is 1100 and B is 1010.
// Doubling the pattern builds a whole column in at most ten steps.
function inputColumn(size: bigint, index: number) {
  const run = size >> BigInt(index + 1);
  let bits = ((1n << run) - 1n) << run;
  for (let width = 2n * run; width < size; width *= 2n) bits |= bits << width;
  return bits;
}

function outputColumns(model: Extract<Chip["model"], { kind: "table" | "gates" }>, inputs: Pin[], outputs: Pin[], columns: bigint[]) {
  if (model.kind === "table") {
    const result = outputs.map(() => 0n);
    for (const row of model.rows) {
      const bit = 1n << BigInt("0b" + row.inputs);
      for (let i = 0; i < outputs.length; i++) {
        if (row.outputs[i] === "1") result[i] = result[i]! | bit;
      }
    }
    return result;
  }

  // Validation rules out cycles. Visit each reachable gate once, even
  // when two branches eventually meet or feed several output pins.
  const drivers = new Map(model.gates.map(gate => [gate.output, gate]));
  const signals = new Map(inputs.map((pin, i) => [pin.name, columns[i]!]));
  function signal(name: string): bigint {
    const known = signals.get(name);
    if (known !== undefined) return known;
    const gate = drivers.get(name)!;
    const [a, b = 0n] = gate.inputs.map(signal);
    const bits = operations[gate.op](a!, b);
    signals.set(name, bits);
    return bits;
  }
  return outputs.map(pin => signal(pin.name));
}

export function compileChip(chip: Chip): {
  inputs: readonly number[];
  outputs: readonly number[];
  evaluate: (values: readonly Level[]) => readonly Level[];
} {
  checkPlaceable(chip);
  if (chip.model.kind !== "table" && chip.model.kind !== "gates") throw new Error("Compare two truth tables or gate circuits.");
  const pins = chip.pins.toSorted((a, b) => a.number - b.number);
  const inputs = pins.filter(pin => pin.role === "input");
  const outputs = pins.filter(pin => pin.role === "output");
  const size = 1n << BigInt(inputs.length);
  const all = (1n << size) - 1n;
  const columns = inputs.map((_, i) => inputColumn(size, i));
  const results = outputColumns(chip.model, inputs, outputs, columns);
  let previous = 0n;
  let levels: readonly Level[] = [];
  function evaluate(values: readonly Level[]): readonly Level[] {
    if (values.length !== inputs.length) throw new Error(`${chip.id} needs ${inputs.length} input levels.`);
    // X and Z leave both possibilities open. Restrict the rows first,
    // then resolve each output independently by agreement across rows.
    let rows = all;
    for (let i = 0; i < inputs.length; i++) {
      const value = values[i];
      if (value === "0") rows &= ~columns[i]!;
      else if (value === "1") rows &= columns[i]!;
      else if (value !== "X" && value !== "Z") throw new Error(`Invalid logic level at ${chip.id}.${inputs[i]!.number}.`);
    }
    if (rows !== previous) {
      levels = Object.freeze(results.map(bits => {
        const high = bits & rows;
        return high === 0n ? "0" : high === rows ? "1" : "X";
      }));
      previous = rows;
    }
    return levels;
  }
  return { inputs: inputs.map(p => p.number), outputs: outputs.map(p => p.number), evaluate };
}
