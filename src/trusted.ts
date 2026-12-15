import { Schema } from "effect";
import { Id } from "./identity.js";
import type { Pin } from "./library.js";
import type { Cell, Gate, Level } from "./logic.js";
import { installed } from "./installed.js";

export const Local = Schema.Struct({
  kind: Schema.Literal("local"), version: Schema.Literal(1),
  key: Id, revision: Schema.Int.check(Schema.isGreaterThan(0)),
});

type Contact = typeof Pin.Type;
export type LocalModel = {
  readonly key: string;
  readonly revision: number;
  readonly pins: readonly Contact[];
  /** Called at startup and when the resolved input vector changes.
   * Return the output levels first, followed by any private state.
   * Previous is undefined at startup. Keep the complete state in this array. */
  readonly sample: Cell["sample"];
};

const sorted = (pins: readonly Contact[]) => pins.toSorted((a, b) => a.number - b.number);

/** Exact, static lookup only. Validation never calls a model's sample function. */
export function findLocal(pins: readonly Contact[], model: typeof Local.Type, registry = installed) {
  const matches = registry.filter(m => m.key === model.key && m.revision === model.revision);
  const label = model.key + " revision " + model.revision;
  if (!matches.length) throw new Error("Local model " + label + " is not installed in this build.");
  if (matches.length !== 1) throw new Error("Duplicate installation of " + label + ".");
  const impl = matches[0]!;
  const expected = sorted(impl.pins);
  if (pins.length !== expected.length || sorted(pins).some((pin, i) => {
    const other = expected[i]!;
    return pin.name !== other.name || pin.role !== other.role || pin.number !== other.number;
  })) throw new Error("Pin mapping does not match " + label + ".");
  return impl;
}

export function localGates(id: string, impl: LocalModel, net: (pin: string) => string): Gate[] {
  const pins = sorted(impl.pins);
  const inputs = pins.filter(p => p.role === "input").map(p => net(id + "." + p.number));
  const outputs = pins.filter(p => p.role === "output");
  const cell: Cell = {
    sample(previous, levels) {
      // The host visits all cells on each event batch. Only an input
      // change can advance this instance, including feedback from a pin.
      if (previous && levels.every((v, i) => v === previous[i])) return previous;
      const prior = previous && Object.freeze(previous.slice(inputs.length));
      const values = impl.sample(prior, Object.freeze([...levels]));
      if (!Array.isArray(values) || values.length < outputs.length || values.length > 256) {
        throw new Error(id + " returned an invalid number of state bits.");
      }
      const state: Level[] = [...values];
      if (!state.every((v, i) => v === "0" || v === "1" || v === "X" || (v === "Z" && i >= outputs.length))) {
        throw new Error(id + " returned an invalid logic level.");
      }
      return Object.freeze([...levels, ...state]);
    },
  };
  return outputs.map((p, i) => {
    const pin = id + "." + p.number;
    return { pin, net: net(pin), inputs, cell, rise: 10, fall: 10, evaluate: state => state[inputs.length + i]! };
  });
}
