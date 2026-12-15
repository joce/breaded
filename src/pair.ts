import type { Cell, Gate, Level } from "./logic.js";

/** Count rising edges. Each complete turn produces exactly one carry edge. */
export function advancePair(modulus: 24 | 60, preset: number, edges: number) {
  if (modulus !== 24 && modulus !== 60) throw new Error("Use a counter modulus of 24 or 60.");
  if (!Number.isInteger(preset) || preset < 0 || preset >= modulus) {
    throw new Error(`Use a whole counter preset from 0 through ${modulus - 1}.`);
  }
  const total = preset + edges;
  return { count: total % modulus, carries: Math.floor(total / modulus) };
}

const bits = (digit: number) => [1, 2, 4, 8].map((mask): Level => digit & mask ? "1" : "0");
const digit = (state: readonly Level[], start: number) =>
  state.slice(start, start + 4).reduce((n, bit, i) => n + (Number(bit) << i), 0);

// One state per package in pin order, with the previous CLK for edge detection.
// CARRY stays high from the wrap until the next rising edge (or RESET).
function state(clock: Level, count: number, carry = false): Level[] {
  return [clock, carry ? "1" : "0", ...bits(count % 10), ...bits(Math.floor(count / 10))];
}

export function pairGates(id: string, net: (pin: string) => string, modulus: 24 | 60, preset: number): Gate[] {
  const initial = advancePair(modulus, preset, 0).count;
  const inputs = [1, 2, 3].map(n => net(id + "." + n));
  const cell: Cell = {
    sample(previous, inputs) {
      const clock = inputs[0]!, reset = inputs[1]!, enable = inputs[2]!;
      const unknown = [clock, "X", "X", "X", "X", "X", "X", "X", "X", "X"] as const;
      if (reset === "1") return state(clock, 0);
      if (reset !== "0") return unknown;
      if (!previous) return state(clock, initial);

      // As for BCD10, losing a known CLK level can conceal a rising edge.
      if ((clock === "X" || clock === "Z") && (previous[0] === "0" || previous[0] === "1")) {
        if (enable !== "0") return unknown;
        return [clock, previous[1] === "0" ? "0" : "X", ...previous.slice(2)];
      }
      if (previous[0] !== "0" || clock !== "1") return [clock, ...previous.slice(1)];
      if (enable === "0") return [clock, "0", ...previous.slice(2)];
      if (enable !== "1" || previous[2] === "X") return unknown;

      const count = digit(previous, 2) + 10 * digit(previous, 6);
      const next = advancePair(modulus, count, 1);
      return state(clock, next.count, next.carries === 1);
    },
  };
  return [4, 5, 6, 8, 9, 10, 11, 12, 13].map((n, i) => {
    const pin = id + "." + n;
    return { pin, net: net(pin), inputs, cell, evaluate: values => values[i + 1]!, rise: 10, fall: 10 };
  });
}
