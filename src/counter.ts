import type { Cell, Gate, Level } from "./logic.js";

const known = (value: Level) => value === "0" || value === "1";

/** State is CLK, whether a definite clock level has arrived, CARRY and
 * data bits. The initial clock level establishes a baseline, never an edge.
 * Later loss of the clock can hide an edge even if EN was low at the time. */
export function counterCell(initial: readonly Level[], increment: (bits: readonly Level[]) => readonly Level[], carry = false): Cell {
  const zeros = initial.map(() => "0" as const);
  const invalid = initial.map(() => "X" as const);
  return {
    sample(previous, inputs) {
      const clock = inputs[0]!, reset = inputs[1]!, enable = inputs[2]!;
      const started = known(clock) || previous?.[1] === "1" ? "1" : "0";
      const unknown = [clock, started, "X", ...invalid] as const;
      if (reset === "1") return [clock, started, "0", ...zeros];
      if (reset !== "0") return unknown;
      if (!previous) return [clock, started, carry ? "1" : "0", ...initial];

      const last = previous[0]!, bits = previous.slice(3);
      if (previous[1] === "1" && (!known(clock) || (!known(last) && clock === "1"))) {
        if (enable !== "0") return unknown;
        return [clock, started, previous[2] === "0" ? "0" : "X", ...bits];
      }
      if (last !== "0" || clock !== "1") return [clock, started, previous[2]!, ...bits];
      if (enable === "0") return [clock, started, "0", ...bits];
      if (enable !== "1" || bits[0] === "X") return unknown;
      return [clock, started, ...increment(bits)];
    },
  };
}

/** Breaded educational counter. Output order is CARRY, Q3, Q2, Q1, Q0. */
export function counterGates(id: string, net: (pin: string) => string, modulus = 10): Gate[] {
  if (!Number.isInteger(modulus) || modulus < 2 || modulus > 16) {
    throw new Error("A four-bit counter needs a modulus from 2 through 16.");
  }
  const inputs = [1, 2, 3].map(n => net(id + "." + n));
  const cell = counterCell(["0", "0", "0", "0"], bits => {
    const count = bits.reduce((n, bit) => n * 2 + Number(bit), 0);
    const next = (count + 1) % modulus;
    const bit = (mask: number): Level => next & mask ? "1" : "0";
    return [next === 0 ? "1" : "0", bit(8), bit(4), bit(2), bit(1)];
  });
  return [4, 6, 7, 8, 9].map((n, i) => {
    const pin = id + "." + n;
    return { pin, net: net(pin), inputs, cell, evaluate: state => state[i + 2]!, rise: 10, fall: 10 };
  });
}
