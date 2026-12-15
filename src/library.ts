import * as Schema from "effect/Schema";
import { Id } from "./identity.js";
import { Bits, Machine, checkMachine } from "./machine.js";
import { Network, checkNetwork } from "./network.js";
import { Local, findLocal } from "./trusted.js";

export const Pin = Schema.Struct({
  name: Id,
  number: Schema.Int.check(Schema.isGreaterThan(0)),
  role: Schema.Literals(["input", "output", "power", "ground"]),
});
export const Gate = Schema.Struct({
  op: Schema.Literals(["and", "or", "not", "xor", "nand", "nor", "xnor"]),
  inputs: Schema.Array(Id),
  output: Id,
});
const Row = Schema.Struct({ inputs: Bits, outputs: Bits });
export const Chip = Schema.Struct({
  id: Id,
  name: Schema.String.check(Schema.isPattern(/\S/, { expected: "a nonblank chip name" })),
  pins: Schema.Array(Pin),
  model: Schema.Union([
    Schema.Struct({ kind: Schema.Literal("table"), rows: Schema.Array(Row) }),
    Schema.Struct({ kind: Schema.Literal("gates"), gates: Schema.Array(Gate) }),
    Machine, Network, Local,
  ]),
});
export type Chip = typeof Chip.Type;
export const Library = Schema.Struct({
  kind: Schema.Literal("library"), version: Schema.Literal(1), chips: Schema.Array(Chip),
});
export type Library = typeof Library.Type;

export const emptyLibrary = (): Library => ({ kind: "library", version: 1, chips: [] });

export function checkLibrary(input: unknown): Library {
  const library = Schema.decodeUnknownSync(Library)(input, { onExcessProperty: "error" });
  const ids = new Set<string>();
  for (const { id, pins, model } of library.chips) {
    if (ids.has(id)) throw new Error(`Duplicate chip ID ${id}.`);
    ids.add(id);
    const roles = new Map<string, typeof Pin.Type.role>();
    const numbers = new Set<number>();
    for (const { name, number, role } of pins) {
      if (roles.has(name)) throw new Error(`${id} has duplicate pin name ${name}.`);
      if (numbers.has(number)) throw new Error(`${id} has duplicate pin number ${number}.`);
      roles.set(name, role);
      numbers.add(number);
    }
    const inputs = pins.filter(pin => pin.role === "input").length;
    const outputs = pins.filter(pin => pin.role === "output").length;
    if (!inputs || !outputs) throw new Error(`${id} needs at least one input and one output pin.`);
    if (model.kind === "table") checkTable(id, model.rows, inputs, outputs);
    else if (model.kind === "gates") checkGates(id, model.gates, roles);
    else if (model.kind === "machine") checkMachine(id, pins, model);
    else if (model.kind === "network") checkNetwork(id, pins, model);
    else findLocal(pins, model);
  }
  return library;
}

export function modelName({ model }: Chip) {
  switch (model.kind) {
    case "machine": return "State machine v1";
    case "network": return "Passive circuit v1";
    case "local": return "Local · " + model.key + " r" + model.revision;
    case "table": return "Truth table";
    case "gates": return "Gates";
  }
}

function checkTable(id: string, rows: readonly (typeof Row.Type)[], inputs: number, outputs: number) {
  const seen = new Set<string>();
  for (const [index, row] of rows.entries()) {
    if (row.inputs.length !== inputs || row.outputs.length !== outputs) {
      throw new Error(`${id} row ${index + 1} needs one bit per pin (${inputs} in, ${outputs} out).`);
    }
    if (seen.has(row.inputs)) throw new Error(`${id} has duplicate truth table inputs ${row.inputs}.`);
    seen.add(row.inputs);
  }
  // Counting distinct binary rows avoids enumerating a potentially enormous table.
  if (seen.size !== 2 ** inputs) throw new Error(`${id} has an incomplete truth table. Include every input combination.`);
}

function checkGates(id: string, gates: readonly (typeof Gate.Type)[], roles: ReadonlyMap<string, typeof Pin.Type.role>) {
  const pending = new Map<string, number>();
  const consumers = new Map<string, string[]>();
  for (const { op, inputs, output } of gates) {
    if (inputs.length !== (op === "not" ? 1 : 2)) {
      throw new Error(`${id} gate ${op} driving ${output} needs ${op === "not" ? "one input" : "two inputs"}.`);
    }
    const role = roles.get(output);
    if (role && role !== "output") throw new Error(`${id} cannot drive ${role} pin ${output}.`);
    if (pending.has(output)) throw new Error(`${id} has multiple gates driving ${output}.`);
    pending.set(output, inputs.length);
    for (const input of inputs) {
      const list = consumers.get(input) ?? [];
      list.push(output);
      consumers.set(input, list);
    }
  }
  for (const [pin, role] of roles) {
    if (role === "output" && !pending.has(pin)) throw new Error(`${id} has no gate driving output ${pin}.`);
  }
  // Resolve each signal once, independent of file order and without recursion.
  const ready: string[] = [];
  for (const input of consumers.keys()) {
    if (roles.get(input) === "input") ready.push(input);
    else if (!pending.has(input)) throw new Error(`${id} has unknown gate input ${input}.`);
  }
  while (ready.length) {
    for (const output of consumers.get(ready.pop()!) ?? []) {
      const remaining = pending.get(output)! - 1;
      if (remaining) pending.set(output, remaining);
      else {
        pending.delete(output);
        ready.push(output);
      }
    }
  }
  if (pending.size) throw new Error(`${id} has a gate cycle blocking ${pending.keys().next().value}.`);
}

export function checkRequirements(requires: readonly string[], library: Library): void {
  const available = new Set(library.chips.map(chip => chip.id));
  const missing = requires.filter(id => !available.has(id));
  if (missing.length) throw new Error("Missing library chips: " + missing.join(", ") + ".");
}
