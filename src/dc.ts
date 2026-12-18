import { solveNonlinear } from "./nonlinear.js";
import { solveLeds } from "./led-network.js";

/** Terminals are net names. Positive current flows from a to b. All units are SI. */
export type Part = { id: string; a: string; b: string } & (
  | { kind: "source"; volts: number; pulse?: { low: number; period: number; duty: number };
      generator?: { wave: "sine" | "triangle" | "square"; hz: number; amplitude: number } }
  | { kind: "inductor"; henries: number }
  | { kind: "resistor"; ohms: number }
  | { kind: "capacitor"; farads: number; initial: number }
  | { kind: "diode"; saturation: number; ideality: number; limit: number; damaged?: boolean }
  | { kind: "npn"; saturation: number; beta: number; reverseBeta: number; base: string; limit: number; damaged?: boolean }
  | { kind: "switch"; closed: boolean }
  | { kind: "led"; drop: number }
);

export type Reading = {
  volts: Record<string, number>;
  amps: Record<string, number>;
  warnings: string[];
};

export class IdealLoop extends Error {
  constructor(readonly part: string) {
    super(`Short circuit or loop of ideal voltage constraints at ${part}.`);
  }
}

export type Warning =
  | { code: "Floating"; net: string; message: string }
  | { code: "Overcurrent"; part: string; message: string };

export function validateParts(parts: readonly Part[]) {
  const nonlinear = parts.some(p => p.kind === "diode" || p.kind === "npn");
  const ids = new Set<string>();
  const nets = new Set<string>();
  let source: (Part & { kind: "source" }) | undefined;
  let led: (Part & { kind: "led" }) | undefined;
  for (const part of parts) {
    if (![part.id, part.a, part.b].every((name) => typeof name === "string" && name.trim())) {
      throw new Error("Parts require an ID and two net names.");
    }
    if (ids.has(part.id)) throw new Error(`Duplicate part ID: ${part.id}`);
    ids.add(part.id);
    if (part.kind === "npn") {
      if (ids.has(part.id + ".base")) throw new Error("Reserved current key " + part.id + ".base");
      ids.add(part.id + ".base");
    }
    nets.add(part.a);
    nets.add(part.b);
    switch (part.kind) {
      case "source":
        if (source && !nonlinear) throw new Error("Only one voltage source is supported.");
        if (!Number.isFinite(part.volts)) throw new Error("Source voltage must be finite.");
        if (part.generator !== undefined) {
          const g = part.generator;
          if (!g || part.pulse || !["sine", "triangle", "square"].includes(g.wave) ||
            !Number.isFinite(g.hz) || g.hz < 0.1 || g.hz > 1e6 || !Number.isFinite(g.amplitude) ||
            g.amplitude <= 0 || Math.abs(part.volts) + g.amplitude > 1000) {
            throw new Error(part.id + " needs a single generator from 0.1 Hz to 1 MHz with positive amplitude within ±1000 V.");
          }
        }
        if (part.pulse !== undefined) {
          const pulse = part.pulse;
          if (!pulse || !Number.isFinite(pulse.low) || !Number.isFinite(pulse.period) || pulse.period <= 0 ||
              !Number.isFinite(pulse.duty) || pulse.duty <= 0 || pulse.duty >= 1) {
            throw new Error(`${part.id} needs a finite low voltage, positive period and duty strictly between 0 and 1.`);
          }
        }
        source ??= part;
        break;
      case "npn":
      case "diode": {
        const params = [part.limit, part.saturation, ...(part.kind === "diode" ? [part.ideality] : [part.beta, part.reverseBeta])];
        if (params.some(n => !Number.isFinite(n) || n <= 0)) throw new Error(`${part.id} needs positive, finite parameters.`);
        if (part.kind === "npn") {
          if (!part.base?.trim()) throw new Error("Unconnected base on " + part.id);
          nets.add(part.base);
        }
        break;
      }
      case "inductor":
        if (nonlinear) throw new Error("Inductors with diodes or transistors are not supported.");
        if (!Number.isFinite(part.henries) || part.henries < 1e-9 || part.henries > 100) {
          throw new Error(part.id + " needs an inductance from 1 nH to 100 H.");
        }
        break;
      case "capacitor":
        if (!Number.isFinite(part.farads) || part.farads <= 0 || !Number.isFinite(part.initial)) {
          throw new Error(`${part.id} needs positive, finite capacitance and a finite initial voltage.`);
        }
        break;
      case "resistor":
        if (!Number.isFinite(part.ohms) || part.ohms <= 0) {
          throw new Error(`${part.id} needs positive, finite resistance.`);
        }
        break;
      case "switch":
        if (typeof part.closed !== "boolean") throw new Error(`Invalid switch state for ${part.id}.`);
        break;
      case "led":
        if (led && nonlinear) throw new Error("Circuits with diodes or transistors support only one LED.");
        if (!Number.isFinite(part.drop) || part.drop <= 0) {
          throw new Error(`${part.id} needs a positive, finite forward drop.`);
        }
        led ??= part;
        break;
      default:
        throw new Error("Unknown component kind.");
    }
  }
  if (!source) throw new Error("A voltage source is required.");
  return { source, led, nets, nonlinear };
}

export function overloads(parts: readonly Part[], reading: Reading) {
  return parts.flatMap(p => {
    const limit = p.kind === "diode" || p.kind === "npn" ? p.limit : p.kind === "led" ? 0.02 : undefined;
    const current = Math.abs(reading.amps[p.id] ?? 0);
    return limit && current > limit * (1 + 1e-10) ? [{
      part: p.id, message: p.id + " exceeds its " + limit * 1000 + " mA " + (p.kind === "npn" ? "collector " : "") + "limit.",
    }] : [];
  });
}

/** DC holds pulses at their starting voltage and treats capacitors as open circuits. */
export function solve(parts: readonly Part[], report?: (warning: Warning) => void): Reading {
  const { source, led, nets, nonlinear } = validateParts(parts);
  if (nonlinear) {
    const result = solveNonlinear(parts);
    for (const issue of overloads(parts, result)) {
      result.warnings.push(issue.message);
      report?.({ code: "Overcurrent", ...issue });
    }
    return result;
  }

  // Test the open-circuit voltage first. A conducting LED clamps its terminals
  // to the forward drop. A floating terminal cannot sustain a DC current.
  const base = parts.filter(p => p.kind !== "capacitor" && p.kind !== "led" && (p.kind !== "switch" || p.closed));
  const leds = parts.filter(p => p.kind === "led");
  const evaluate = (branches: readonly Part[]) =>
    prepare(branches, source.b, 0, false, { refineDC: leds.length > 1 })(source.volts);
  let result = leds.length > 1 ? solveLeds(base, leds, evaluate) : evaluate(base);
  const warnings: string[] = [];
  function warn(issue: Warning) {
    warnings.push(issue.message);
    report?.(issue);
  }
  if (led && leds.length === 1) {
    const a = result.volts.get(led.a);
    const b = result.volts.get(led.b);
    // Roundoff at the exact threshold must not turn an open LED into
    // another ideal voltage constraint in parallel with the supply.
    const tolerance = 32 * Number.EPSILON * Math.max(Math.abs(a ?? 0), Math.abs(b ?? 0), led.drop);
    if (a !== undefined && b !== undefined && a - b - led.drop > tolerance) {
      result = evaluate([...base, led]);
    }
  }
  for (const { id } of leds) {
    // Allow a picoamp of roundoff at the exact rated current.
    if ((result.amps.get(id) ?? 0) > 0.02 + 1e-12) {
      warn({ code: "Overcurrent", part: id, message: `${id} overcurrent: above the example LED's 20 mA limit.` });
    }
  }
  for (const net of nets) {
    if (!result.volts.has(net)) warn({ code: "Floating", net, message: `Floating net ${net} has no defined voltage.` });
  }
  return {
    volts: Object.fromEntries(result.volts),
    amps: Object.fromEntries(parts.map(({ id }) => [id, result.amps.get(id) ?? 0])),
    warnings,
  };
}

/** Compile the conducting branches once. Only the right-hand side changes between steps. */
export function prepare(branches: readonly Part[], ground: string, dt: number, holdCurrent = false,
  { refineDC = false } = {}) {
  // Only the source-connected island has a reference voltage. DC reports
  // omitted nets as floating. Transient mode rejects them.
  const neighbors = new Map<string, string[]>();
  function link(a: string, b: string) {
    if (!neighbors.has(a)) neighbors.set(a, []);
    neighbors.get(a)!.push(b);
  }
  for (const { a, b } of branches) {
    link(a, b);
    link(b, a);
  }
  const nodes = new Set([ground]);
  for (const net of nodes) {
    for (const other of neighbors.get(net)!) nodes.add(other);
  }
  const active = branches.filter((p) => nodes.has(p.a));
  nodes.delete(ground);
  const index = new Map([...nodes].map((net, i) => [net, i]));

  // Modified nodal analysis. The first unknowns are node voltages. Each
  // voltage constraint or capacitor adds a branch current and an equation.
  const size = nodes.size + active.filter((p) => p.kind !== "resistor").length;
  const rows = Array.from({ length: size }, () => new Float64Array(size));
  const currentIndex = new Map<string, number>();
  // Cycles of ideal voltage constraints give inconsistent voltages or
  // indeterminate currents. Detect them before numerical roundoff can mask one.
  const parent = new Map<string, string>();
  function root(net: string) {
    while (parent.has(net)) net = parent.get(net)!;
    return net;
  }
  function add(i: number | undefined, j: number | undefined, value: number) {
    if (i !== undefined && j !== undefined) rows[i]![j] = rows[i]![j]! + value;
  }
  for (const p of active) {
    const a = index.get(p.a);
    const b = index.get(p.b);
    if (p.kind === "resistor") {
      const g = 1 / p.ohms;
      add(a, a, g);
      add(b, b, g);
      add(a, b, -g);
      add(b, a, -g);
    } else {
      const i = nodes.size + currentIndex.size;
      currentIndex.set(p.id, i);
      add(a, i, 1);
      add(b, i, -1);
      // Backward Euler gives Vab - (dt/C) I = previous Vab. At an
      // instantaneous sample (dt = 0), capacitor voltage is prescribed.
      if (p.kind === "capacitor" && dt > 0) {
        add(i, i, -dt / p.farads);
      } else if (p.kind === "inductor" && dt > 0) {
        // Vab = L (I - Iprevious) / dt. In steady DC the coil is a short.
        add(i, i, -p.henries / dt);
      } else if (p.kind === "inductor" && holdCurrent) {
        add(i, i, 1);
        continue;
      } else {
        const from = root(p.a);
        const to = root(p.b);
        if (from === to) {
          if (p.kind === "capacitor") {
            throw new Error(`Ideal voltage loop at ${p.id}. Add a resistor in series with the capacitor.`);
          }
          throw new IdealLoop(p.id);
        }
        parent.set(from, to);
      }
      add(i, a, 1);
      add(i, b, -1);
    }
  }
  // At an edge, prescribed coil currents alone cannot fix the voltage of
  // an island attached only through coils (e.g. between two series coils).
  // Replace one redundant KCL row per island by its derivative, sum V/L = 0.
  const cuts: { id: string; sign: number }[][] = [];
  if (holdCurrent && !dt && active.some(p => p.kind === "inductor")) {
    parent.clear();
    for (const p of active) {
      if (p.kind === "inductor") continue;
      const a = root(p.a), b = root(p.b);
      if (a !== b) parent.set(a, b);
    }
    for (const island of new Set([...nodes].map(root))) {
      if (island === root(ground)) continue;
      const row = index.get(island)!;
      rows[row]!.fill(0);
      const cut = [];
      for (const p of active) {
        if (p.kind !== "inductor") continue;
        const sign = Number(root(p.a) === island) - Number(root(p.b) === island);
        if (!sign) continue;
        add(row, index.get(p.a), sign / p.henries);
        add(row, index.get(p.b), -sign / p.henries);
        cut.push({ id: p.id, sign });
      }
      cuts.push(cut);
    }
  }
  const evaluate = factor(rows);
  return (supply: number | ReadonlyMap<string, number>, previous?: Readonly<Record<string, number>>,
    previousAmps?: Readonly<Record<string, number>>) => {
    const rhs = new Float64Array(size);
    for (const cut of cuts) {
      let sum = 0, scale = 0;
      for (const { id, sign } of cut) {
        const current = previousAmps?.[id] ?? 0;
        sum += sign * current;
        scale += Math.abs(current);
      }
      if (Math.abs(sum) > 1e-10 * scale) {
        throw new Error("Opening the path through " + cut[0]!.id + " interrupts stored current. Add a parallel return path.");
      }
    }
    for (const p of active) {
      if (p.kind === "resistor" || p.kind === "switch" || p.kind === "diode" || p.kind === "npn") continue;
      rhs[currentIndex.get(p.id)!] = p.kind === "source" ? (typeof supply === "number" ? supply : supply.get(p.id)!)
        : p.kind === "inductor" ? (dt ? -p.henries / dt : 1) * (previousAmps?.[p.id] ?? 0)
        : p.kind === "led" ? p.drop : previous ? previous[p.id]! : p.initial;
    }
    const x = evaluate(rhs);
    if (refineDC) {
      // A low resistance between two nearly equal voltages makes the
      // assembled conductances prone to cancellation. Recompute KCL from
      // physical branch currents and solve once for the remaining error.
      const residual = new Float64Array(size);
      for (const p of active) {
        const a = index.get(p.a), b = index.get(p.b);
        const drop = (a === undefined ? 0 : x[a]!) - (b === undefined ? 0 : x[b]!);
        const i = currentIndex.get(p.id);
        const current = p.kind === "resistor" ? drop / p.ohms : x[i!]!;
        if (i !== undefined) residual[i] = rhs[i]! - drop;
        if (a !== undefined) residual[a] = residual[a]! - current;
        if (b !== undefined) residual[b] = residual[b]! + current;
      }
      const correction = evaluate(residual);
      for (let i = 0; i < size; ++i) x[i] = x[i]! + correction[i]!;
    }
    const volts = new Map([[ground, 0]]);
    for (const [net, i] of index) volts.set(net, x[i]!);
    const amps = new Map<string, number>();
    for (const p of active) {
      const current = p.kind === "resistor"
        ? (volts.get(p.a)! - volts.get(p.b)!) / p.ohms
        : x[currentIndex.get(p.id)!]!;
      if (!Number.isFinite(current)) throw new Error("Current outside numerical range.");
      amps.set(p.id, current);
    }
    return { volts, amps };
  };
}

/** In-place LU factorization with partial pivoting for a small dense matrix. */
export function factor(rows: Float64Array[]) {
  const n = rows.length;
  const order = rows.map((_, i) => i);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let i = col + 1; i < n; i++) {
      if (Math.abs(rows[i]![col]!) > Math.abs(rows[pivot]![col]!)) pivot = i;
    }
    const top = rows[pivot]!;
    if (top[col] === 0) {
      throw new Error("Short circuit or conflicting ideal voltage constraints. Check the wiring.");
    }
    rows[pivot] = rows[col]!;
    rows[col] = top;
    [order[pivot], order[col]] = [order[col]!, order[pivot]!];
    for (let i = col + 1; i < n; i++) {
      const row = rows[i]!;
      const multiplier = row[col]! / top[col]!;
      row[col] = multiplier;
      if (multiplier === 0) continue;
      for (let j = col + 1; j < n; j++) row[j] = row[j]! - multiplier * top[j]!;
    }
  }
  return (rhs: Float64Array) => {
    const x = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let value = rhs[order[i]!]!;
      for (let j = 0; j < i; j++) value -= rows[i]![j]! * x[j]!;
      x[i] = value;
    }
    for (let i = n - 1; i >= 0; i--) {
      const row = rows[i]!;
      let value = x[i]!;
      for (let j = i + 1; j < n; j++) value -= row[j]! * x[j]!;
      const answer = value / row[i]!;
      if (!Number.isFinite(answer)) throw new Error("Solution outside numerical range.");
      x[i] = answer === 0 ? 0 : answer;
    }
    return x;
  };
}
