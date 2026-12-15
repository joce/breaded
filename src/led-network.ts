import type { Part } from "./dc.js";

type Led = Part & { kind: "led" };
type Point = { volts: Map<string, number>; amps: Map<string, number> };
type Evaluate = (branches: readonly Part[]) => Point;

export class LedConflict extends Error {
  readonly ids: readonly string[];
  readonly reason: "ambiguous" | "overdriven";
  constructor(ids: readonly string[], reason: LedConflict["reason"]) {
    const names = ids.join(", ");
    super(reason === "ambiguous"
      ? `The ideal LED model cannot determine how current divides through ${names}. Give each branch its own series resistor.`
      : `The supply exceeds the combined forward drop of ${names} with no resistance in the path. Add a resistor in series.`);
    this.ids = ids;
    this.reason = reason;
  }
}

// Bound the required voltage from each rail, counting LED drops and
// optimistically treating resistors as wires. Reverse the walk from the
// low rail. Every conducting LED needs a complete path with voltage to spare.
function minimumDrops(parts: readonly Part[], start: string, reverse: boolean) {
  const drops = new Map([[start, 0]]);
  for (let pass = 0; pass < parts.length; pass++) {
    let changed = false;
    for (const p of parts) {
      if (p.kind === "source") continue;
      const from = reverse ? p.b : p.a, to = reverse ? p.a : p.b;
      const a = drops.get(from) ?? Infinity, b = drops.get(to) ?? Infinity;
      const next = a + (p.kind === "led" ? p.drop : 0);
      if (next < b) {
        drops.set(to, next);
        changed = true;
      } else if (p.kind !== "led" && b < a) {
        drops.set(from, b);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return (net: string) => drops.get(net) ?? Infinity;
}

// A string can conduct even if none of its individual LEDs initially has
// two referenced terminals. Span the floating islands with temporary clamps.
// Each joins separate components, so its initial current is exactly zero.
function initialClamps(base: readonly Part[], leds: readonly Led[]) {
  const parent = new Map<string, string>();
  function root(net: string) {
    while (parent.has(net)) net = parent.get(net)!;
    return net;
  }
  function join({ a, b }: Part) {
    const from = root(a), to = root(b);
    if (from === to) return false;
    parent.set(from, to);
    return true;
  }
  base.forEach(join);
  return new Map(leds.filter(join).map(led => [led, 0]));
}

function bias(led: Led, volts: ReadonlyMap<string, number>, supply: number) {
  const a = volts.get(led.a), b = volts.get(led.b);
  if (a === undefined || b === undefined) return;
  const excess = a - b - led.drop;
  // The last LED in a string can inherit roundoff from every preceding drop.
  const tolerance = 32 * Number.EPSILON * Math.max(supply, Math.abs(a), Math.abs(b), led.drop);
  return Math.abs(excess) <= tolerance ? 0 : Math.sign(excess);
}

type Step = { led: Led; forward: boolean };

// Current can be transferred along an ideal path without changing any
// resistor voltage. When testing a redistribution, a backwards step can
// only reduce an LED's existing current, never drive it below zero.
function idealPath(from: string, to: string, parts: readonly Part[], currents?: ReadonlyMap<Led, number>) {
  const paths = new Map<string, Step[]>([[from, []]]);
  for (const [net, steps] of paths) {
    if (net === to) return steps;
    for (const p of parts) {
      if (p.kind === "resistor" || (p.a !== net && p.b !== net)) continue;
      const forward = p.a === net;
      const next = forward ? p.b : p.a;
      if (paths.has(next)) continue;
      if (p.kind === "led" && !forward && currents && !currents.get(p)) continue;
      paths.set(next, p.kind === "led" ? [...steps, { led: p, forward }] : steps);
    }
  }
}

function addClamp(led: Led, branches: readonly Part[], currents: Map<Led, number>) {
  const path = idealPath(led.b, led.a, branches);
  if (!path) {
    currents.set(led, 0);
    return;
  }
  // A lower drop can displace an existing clamp. Transfer current around
  // the cycle until a backwards LED opens, keeping the matrix nonsingular.
  let leaving: Led | undefined;
  for (const step of path) {
    if (!step.forward && (!leaving || currents.get(step.led)! < currents.get(leaving)!)) leaving = step.led;
  }
  if (!leaving) throw new LedConflict([led.id, ...path.map(s => s.led.id)], "overdriven");
  const transfer = currents.get(leaving)!;
  for (const { led: other, forward } of path) {
    currents.set(other, currents.get(other)! + (forward ? transfer : -transfer));
  }
  currents.delete(leaving);
  currents.set(led, transfer);
}

/** Solve with clamped LEDs as ideal voltage sources. At equilibrium every
 * clamped current is nonnegative and no open LED exceeds its forward drop. */
export function solveLeds(base: readonly Part[], all: readonly Led[], evaluate: Evaluate): Point {
  const source = base.find(p => p.kind === "source")!;
  const supply = Math.abs(source.volts);
  const parts = [...base, ...all];
  const fromHigh = minimumDrops(parts, source.volts < 0 ? source.b : source.a, false);
  const toLow = minimumDrops(parts, source.volts < 0 ? source.a : source.b, true);
  // Use the full supply scale at the threshold of a long series string.
  const leds = all.filter(p => fromHigh(p.a) + p.drop + toLow(p.b) < supply * (1 - 32 * Number.EPSILON));
  const currents = initialClamps(base, leds);
  for (let iteration = 0; iteration < 8 * leds.length + 16; iteration++) {
    const branches = [...base, ...currents.keys()];
    const point = evaluate(branches);
    const { volts, amps } = point;
    // A nominally open branch may carry a few ulps of cancellation noise.
    // Check its open voltage before discarding a genuinely tiny current.
    let noise = 0;
    for (const p of base) {
      if (p.kind !== "resistor") continue;
      const scale = Math.max(supply, Math.abs(volts.get(p.a) ?? 0), Math.abs(volts.get(p.b) ?? 0));
      noise = Math.max(noise, 64 * Number.EPSILON * scale / p.ohms);
    }
    const trial = new Map<Led, number>();
    let fraction = 1;
    let leaving: Led | undefined;
    for (const [led, before] of currents) {
      let after = iteration === 0 ? 0 : amps.get(led.id) ?? 0;
      if (after && Math.abs(after) <= noise) {
        const open = evaluate(branches.filter(p => p !== led));
        if (bias(led, open.volts, supply) !== Math.sign(after)) after = 0;
      }
      trial.set(led, after);
      if (after >= 0) continue;
      const limit = before / (before - after);
      if (!leaving || limit < fraction) {
        fraction = limit;
        leaving = led;
      }
    }
    // Interpolate between two current-balanced solutions only as far as
    // the first LED reaching zero. Opening all negative trials can lose a path.
    for (const [led, before] of currents) {
      currents.set(led, Math.max(0, (1 - fraction) * before + fraction * trial.get(led)!));
    }
    if (leaving) {
      currents.delete(leaving);
      continue;
    }
    const next = leds.find(p => !currents.has(p) && bias(p, volts, supply) === 1);
    if (next) {
      addClamp(next, branches, currents);
      continue;
    }

    // Only a lit LED can give up current to an alternative path. Two dark
    // LEDs at threshold have no current to share. Keep the temporary clamps
    // for this check so an equal-drop parallel string is visible too.
    const tight = [...base, ...leds.filter(p => currents.has(p) || bias(p, volts, supply) === 0)];
    const lit = [...currents.keys()].filter(p => currents.get(p)! > 0);
    for (const led of lit) {
      const path = idealPath(led.a, led.b, tight.filter(p => p !== led), currents);
      if (path) throw new LedConflict([led.id, ...path.map(s => s.led.id)], "ambiguous");
    }
    // Drop temporary voltage references so the caller can report floating nets.
    return lit.length === currents.size ? point : evaluate([...base, ...lit]);
  }
  throw new Error("Could not settle the LED currents. Check the wiring and add series resistance to each branch.");
}
