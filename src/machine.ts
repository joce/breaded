import * as Schema from "effect/Schema";
import { Id } from "./identity.js";
import type { Pin } from "./library.js";
import type { Cell, Gate, Level } from "./logic.js";

type Pins = readonly (typeof Pin.Type)[];
export const Bits = Schema.String.check(Schema.isPattern(/^[01]+$/, { expected: "a string of binary digits" }));
export const Machine = Schema.Struct({
  kind: Schema.Literal("machine"),
  version: Schema.Literal(1),
  clock: Id,
  reset: Id,
  initial: Bits,
  states: Schema.Array(Schema.Struct({ bits: Bits, next: Schema.Array(Bits) })),
});

export function checkMachine(id: string, pins: Pins, model: typeof Machine.Type): void {
  const inputs = pins.filter(pin => pin.role === "input");
  const outputs = pins.filter(pin => pin.role === "output").length;
  if (model.clock === model.reset) throw new Error(`${id} needs distinct clock and reset inputs.`);
  for (const role of ["clock", "reset"] as const) {
    if (!inputs.some(pin => pin.name === model[role])) {
      throw new Error(`${id} ${role} must name an input pin. Check ${model[role]}.`);
    }
  }
  const count = model.states.length;
  if (count < 1 || count > 256) throw new Error(`${id} needs 1 to 256 states.`);
  if (inputs.length > 10) throw new Error(`${id} allows up to 8 inputs in addition to clock and reset.`);
  const columns = 2 ** (inputs.length - 2);
  if (count * columns > 4096) throw new Error(`${id} exceeds the limit of 4096 transitions.`);
  const seen = new Set<string>();
  for (const { bits, next } of model.states) {
    if (bits.length !== outputs) throw new Error(`${id} state ${bits} needs one bit per output pin (${outputs}).`);
    if (seen.has(bits)) throw new Error(`${id} has duplicate state ${bits}.`);
    seen.add(bits);
    if (next.length !== columns) {
      throw new Error(`${id} state ${bits} needs one transition per input combination (${columns}).`);
    }
  }
  if (!seen.has(model.initial)) throw new Error(`${id} has unknown initial state ${model.initial}.`);
  for (const { bits, next } of model.states) {
    for (const target of next) {
      if (!seen.has(target)) throw new Error(`${id} state ${bits} leads to unknown state ${target}.`);
    }
  }
}

const levels = (bits: string) => Array.from(bits, (bit): Level => bit === "1" ? "1" : "0");

// Store the last clock, whether a definite clock has arrived, then the
// Moore output bits. A delayed first clock establishes a baseline too.
function machineCell(model: typeof Machine.Type): Cell {
  const transitions = new Map(model.states.map(({ bits, next }) => [bits, next]));
  const initial = levels(model.initial);
  const unknown = initial.map(() => "X" as const);
  return {
    sample(previous, inputs) {
      const clock = inputs[0] === "Z" ? "X" : inputs[0]!;
      const reset = inputs[1];
      const started = previous?.[1] === "1" || clock !== "X";
      const store = (bits: readonly Level[]): Level[] => [clock, started ? "1" : "0", ...bits];
      if (reset === "1") return store(initial);
      if (reset !== "0") return store(unknown);
      if (!previous) return store(initial);

      const last = previous[0];
      // Once established, losing the clock can hide an edge. Only reset
      // can restore a known state after an uncertain transition.
      if (previous[1] === "1" && (clock === "X" || (last === "X" && clock === "1"))) return store(unknown);
      if (clock === last) return previous;
      const bits = previous.slice(2);
      if (last !== "0" || clock !== "1") return store(bits);
      let column = 0;
      for (const value of inputs.slice(2)) {
        if (value !== "0" && value !== "1") return store(unknown);
        column = 2 * column + Number(value);
      }
      const target = transitions.get(bits.join(""))?.[column];
      return store(target === undefined ? unknown : levels(target));
    },
  };
}

export function machineGates(id: string, pins: Pins, model: typeof Machine.Type, net: (pin: string) => string): Gate[] {
  const ordered = pins.toSorted((a, b) => a.number - b.number);
  const wire = (pin: typeof Pin.Type) => net(id + "." + pin.number);
  const data = ordered.filter(p => p.role === "input" && p.name !== model.clock && p.name !== model.reset);
  const controls = [model.clock, model.reset].map(name => ordered.find(pin => pin.name === name)!);
  const inputs = [...controls, ...data].map(wire);
  const cell = machineCell(model);
  return ordered.filter(p => p.role === "output").map((pin, i) => ({
    pin: id + "." + pin.number, net: wire(pin), inputs, cell, rise: 10, fall: 10,
    evaluate: state => state[i + 2]!,
  }));
}
