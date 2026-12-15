import type { Cell, Gate, Level } from "./logic.js";

/** Breaded educational counter. State order is CLK, CARRY, Q3, Q2, Q1, Q0.
 * The initial clock level establishes a baseline, never a rising edge.
 * RESET is asynchronous. EN is sampled only on a rising edge. */
export function counterGates(id: string, net: (pin: string) => string, modulus = 10): Gate[] {
  if (!Number.isInteger(modulus) || modulus < 2 || modulus > 16) {
    throw new Error("A four-bit counter needs a modulus from 2 through 16.");
  }
  const inputs = [1, 2, 3].map(n => net(id + "." + n));
  const cell: Cell = {
    sample(previous, inputs) {
      const clock = inputs[0]!, reset = inputs[1]!, enable = inputs[2]!;
      const zero = [clock, "0", "0", "0", "0", "0"] as const;
      const unknown = [clock, "X", "X", "X", "X", "X"] as const;
      if (reset === "1") return zero;
      if (reset !== "0") return unknown;
      if (!previous) return zero;

      // A floating or contended clock after an established level can
      // hide a pulse. A definite reset is required to recover the count.
      if ((clock === "X" || clock === "Z") && (previous[0] === "0" || previous[0] === "1")) {
        if (enable !== "0") return unknown;
        return [clock, previous[1] === "0" ? "0" : "X", ...previous.slice(2)];
      }
      if (previous[0] !== "0" || clock !== "1") return [clock, ...previous.slice(1)];
      if (enable === "0") return [clock, "0", ...previous.slice(2)];
      if (enable !== "1" || previous[2] === "X") return unknown;

      const count = previous.slice(2).reduce((n, bit) => n * 2 + Number(bit), 0);
      const next = (count + 1) % modulus;
      const bit = (mask: number): Level => next & mask ? "1" : "0";
      return [clock, next === 0 ? "1" : "0", bit(8), bit(4), bit(2), bit(1)];
    },
  };
  return [4, 6, 7, 8, 9].map((n, i) => {
    const pin = id + "." + n;
    return { pin, net: net(pin), inputs, cell, evaluate: state => state[i + 1]!, rise: 10, fall: 10 };
  });
}
