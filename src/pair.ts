import { counterCell } from "./counter.js";
import type { Gate, Level } from "./logic.js";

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

export function pairGates(id: string, net: (pin: string) => string, modulus: 24 | 60, preset: number, carry = false): Gate[] {
  const initial = advancePair(modulus, preset, 0).count;
  const inputs = [1, 2, 3].map(n => net(id + "." + n));
  const encode = (n: number) => [...bits(n % 10), ...bits(Math.floor(n / 10))];
  const cell = counterCell(encode(initial), values => {
    const count = digit(values, 0) + 10 * digit(values, 4);
    const next = advancePair(modulus, count, 1);
    return [next.carries ? "1" : "0", ...encode(next.count)];
  }, carry);
  return [4, 5, 6, 8, 9, 10, 11, 12, 13].map((n, i) => {
    const pin = id + "." + n;
    return { pin, net: net(pin), inputs, cell, evaluate: values => values[i + 2]!, rise: 10, fall: 10 };
  });
}
