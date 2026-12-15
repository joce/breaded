import { factor, IdealLoop, type Part, type Reading } from "./dc.js";

const thermalVoltage = 0.0258649; // kT/q at 27 °C
const iterations = 80;
type Step = { readonly dt: number; readonly previous?: Readonly<Record<string, number>> };

export class FloatingTerminal extends Error {
  constructor(readonly part: string, readonly net: string) {
    super(`Floating net ${net} at ${part}. Connect it to the supply circuit.`);
  }
}
type Semiconductor = Part & { kind: "diode" | "npn" };

function terminals(p: Part) {
  return p.kind === "npn" ? [p.a, p.b, p.base] : [p.a, p.b];
}

/** Number node voltages and the branch currents needed by voltage constraints. */
function topology(parts: readonly Part[], step?: Step) {
  const ground = parts.find(p => p.kind === "source")?.b;
  if (!ground) throw new Error("A voltage source is required.");
  const nodes = new Map<string, number>();
  const constraints = new Map<string, number>();
  const parent = new Map<string, string>();
  function root(net: string) {
    while (parent.has(net)) net = parent.get(net)!;
    return net;
  }
  function join(a: string, b: string) {
    const from = root(a);
    const to = root(b);
    if (from === to) return false;
    parent.set(from, to);
    return true;
  }
  // Check ideal constraints first. A loop is underdetermined or inconsistent
  // even when roundoff happens to leave a nonzero pivot.
  for (const p of parts) {
    for (const name of terminals(p)) {
      if (!name?.trim()) throw new Error("Unconnected pin on " + p.id);
      if (name !== ground && !nodes.has(name)) nodes.set(name, nodes.size);
    }
    if (p.kind === "source" || (p.kind === "switch" && p.closed) || (p.kind === "capacitor" && step)) {
      constraints.set(p.id, constraints.size);
      if ((p.kind !== "capacitor" || step?.dt === 0) && !join(p.a, p.b)) throw new IdealLoop(p.id);
    }
  }
  for (const p of parts) {
    if (p.kind === "resistor" || (p.kind === "capacitor" && step)) join(p.a, p.b);
    if ((p.kind === "diode" || p.kind === "npn") && !p.damaged) {
      join(p.a, p.b);
      if (p.kind === "npn") join(p.base, p.b);
    }
  }
  for (const p of parts) {
    for (const net of terminals(p)) {
      if (root(net) !== root(ground)) {
        throw new FloatingTerminal(p.id, net);
      }
    }
  }
  return { ground, nodes, constraints };
}

/** Solve validated parts at DC, at an edge (dt = 0), or after a backward Euler step. */
export function solveNonlinear(parts: readonly Part[], step?: Step): Reading {
  if (parts.length > 128) throw new Error("Nonlinear analysis supports up to 128 parts.");
  if (step && (!Number.isFinite(step.dt) || step.dt < 0)) throw new Error("Invalid time step.");
  const led = parts.find(p => p.kind === "led");
  if (!led) return operatingPoint(parts, step);
  // Use the same open-or-clamped LED as the linear solver. Append its
  // constraint last so the original source still sets the reference.
  const rest = parts.filter(p => p !== led);
  const { id, a, b, drop } = led;
  const off = operatingPoint([...rest, { kind: "switch", closed: false, id, a, b }], step);
  if (off.volts[a]! - off.volts[b]! <= drop + 1e-10) return off;
  const on = operatingPoint([...rest, { kind: "source", volts: drop, id, a, b }], step);
  if (on.amps[id]! < -1e-12) throw new Error("Inconsistent LED current at " + id + ". Check its return path.");
  return on;
}

function operatingPoint(parts: readonly Part[], step?: Step): Reading {
  const { ground, nodes, constraints } = topology(parts, step);
  const size = nodes.size + constraints.size;
  const x = new Float64Array(size);
  const index = (name: string) => nodes.get(name) ?? -1;
  const devices = parts.filter(p => p.kind === "diode" || p.kind === "npn").map(p => p.id);
  function failure(reason: string, device = devices.join(", ")) {
    return new Error(`Could not converge for ${device}. ${reason} Check the wiring, add a series resistor or lower the supply.`);
  }

  for (let iteration = 0; iteration < iterations; iteration++) {
    // F(x) is the net current leaving each node followed by the voltage
    // errors of ideal branches and capacitor companion models.
    const residual = new Float64Array(size);
    const scale = new Float64Array(size);
    const rows = Array.from({ length: size }, () => new Float64Array(size));
    const amps = new Map<string, number>();
    const junctions: { a: number; b: number; voltage: number; vt: number }[] = [];
    function add(i: number, j: number, value: number) {
      if (i >= 0 && j >= 0) rows[i]![j] = rows[i]![j]! + value;
    }
    function balance(i: number, value: number) {
      if (i < 0) return;
      residual[i] = residual[i]! + value;
      scale[i] = scale[i]! + Math.abs(value);
    }
    function flow(a: number, b: number, current: number, derivatives: [number, number][]) {
      if (!Number.isFinite(current)) throw failure("Current outside numerical range.");
      balance(a, current);
      balance(b, -current);
      for (const [j, slope] of derivatives) {
        add(a, j, slope);
        add(b, j, -slope);
      }
      return current;
    }
    function junction(p: Semiconductor, a: number, b: number) {
      const vt = thermalVoltage * (p.kind === "diode" ? p.ideality : 1);
      const voltage = (x[a] ?? 0) - (x[b] ?? 0);
      const exponent = voltage / vt;
      if (exponent > 80) throw failure("Forward junction voltage is outside the model range.", p.id);
      junctions.push({ a, b, voltage, vt });
      return { i: p.saturation * Math.expm1(exponent), g: p.saturation * Math.exp(exponent) / vt };
    }
    for (const p of parts) {
      const a = index(p.a);
      const b = index(p.b);
      const voltage = (x[a] ?? 0) - (x[b] ?? 0);
      const constraint = constraints.get(p.id);
      let current = 0;
      if (constraint !== undefined) {
        const i = nodes.size + constraint;
        current = flow(a, b, x[i]!, [[i, 1]]);
        // Vab - (dt/C) I = previous Vab. At an edge the voltage holds.
        const target = p.kind === "source" ? p.volts : p.kind === "capacitor"
          ? (step?.previous ? step.previous[p.id]! : p.initial) : 0;
        if (!Number.isFinite(target)) throw new Error(`Invalid voltage at ${p.id}.`);
        const resistance = p.kind === "capacitor" ? step!.dt / p.farads : 0;
        balance(i, voltage);
        balance(i, -target);
        balance(i, -resistance * current);
        add(i, a, 1);
        add(i, b, -1);
        add(i, i, -resistance);
      } else if (p.kind === "resistor") {
        current = flow(a, b, voltage / p.ohms, [[a, 1 / p.ohms], [b, -1 / p.ohms]]);
      } else if (p.kind === "diode" && !p.damaged) {
        const d = junction(p, a, b);
        current = flow(a, b, d.i, [[a, d.g], [b, -d.g]]);
      } else if (p.kind === "npn") {
        // Ebers–Moll with transport saturation current. Stamp collector
        // and base currents into the emitter so Ie = -(Ic + Ib).
        let baseCurrent = 0;
        if (!p.damaged) {
          const base = index(p.base);
          const f = junction(p, base, b);
          const r = junction(p, base, a);
          const reverse = r.g + r.g / p.reverseBeta;
          current = flow(a, b, f.i - r.i - r.i / p.reverseBeta,
            [[a, reverse], [b, -f.g], [base, f.g - reverse]]);
          baseCurrent = flow(base, b, f.i / p.beta + r.i / p.reverseBeta,
            [[a, -r.g / p.reverseBeta], [b, -f.g / p.beta], [base, f.g / p.beta + r.g / p.reverseBeta]]);
        }
        amps.set(p.id + ".base", baseCurrent);
      }
      amps.set(p.id, current);
    }

    // Solve J dx = F(x). A small update alone could mask a large KCL error
    // in a steep junction, so require agreement in both volts and amps.
    let dx: Float64Array;
    try {
      dx = factor(rows)(residual);
    } catch (error) {
      throw failure(error instanceof Error ? error.message : String(error));
    }
    // Limit each forward step to four thermal voltages past zero or the
    // present forward bias. Use the same damping on every unknown.
    let damping = 1;
    for (const { a, b, voltage, vt } of junctions) {
      const rise = (dx[b] ?? 0) - (dx[a] ?? 0);
      if (rise > 0) damping = Math.min(damping, (4 * vt - Math.min(0, voltage)) / rise);
    }
    const settled = iteration > 0 && damping === 1 && dx.every((change, i) => {
      const node = i < nodes.size;
      return Math.abs(change) <= (node ? 1e-10 : 1e-13) + 1e-10 * Math.abs(x[i]!) &&
        Math.abs(residual[i]!) <= (node ? 1e-13 : 1e-10) + 1e-10 * scale[i]!;
    });
    if (settled) {
      const volts = new Map([[ground, 0]]);
      for (const [name, i] of nodes) volts.set(name, x[i]!);
      return { volts: Object.fromEntries(volts), amps: Object.fromEntries(amps), warnings: [] };
    }
    for (let i = 0; i < size; i++) x[i] = x[i]! - damping * dx[i]!;
  }
  throw failure(`No solution after ${iterations} iterations.`);
}
