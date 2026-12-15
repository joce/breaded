/** Terminals are net names. Positive current flows from a to b. All units are SI. */
export type Part = { id: string; a: string; b: string } & (
  | { kind: "source"; volts: number }
  | { kind: "resistor"; ohms: number }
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

/** One ideal DC source (b is ground), switches, resistors and at most one LED. */
export function solve(parts: readonly Part[], report?: (warning: Warning) => void): Reading {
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
    nets.add(part.a);
    nets.add(part.b);
    switch (part.kind) {
      case "source":
        if (source) throw new Error("Only one DC source is supported.");
        if (!Number.isFinite(part.volts)) throw new Error("Source voltage must be finite.");
        source = part;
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
        if (led) throw new Error("Only one LED is supported.");
        if (!Number.isFinite(part.drop) || part.drop <= 0) {
          throw new Error(`${part.id} needs a positive, finite forward drop.`);
        }
        led = part;
        break;
      default:
        throw new Error("Unknown component kind.");
    }
  }
  if (!source) throw new Error("A DC source is required.");

  // Test the open-circuit voltage first. A conducting LED clamps its terminals
  // to the forward drop. A floating terminal cannot sustain a DC current.
  const base = parts.filter((p) => p.kind !== "led" && (p.kind !== "switch" || p.closed));
  let result = analyze(base, source.b);
  const warnings: string[] = [];
  function warn(issue: Warning) {
    warnings.push(issue.message);
    report?.(issue);
  }
  if (led) {
    const a = result.volts.get(led.a);
    const b = result.volts.get(led.b);
    // Roundoff at the exact threshold must not turn an open LED into
    // another ideal voltage constraint in parallel with the supply.
    const tolerance = 32 * Number.EPSILON * Math.max(Math.abs(a ?? 0), Math.abs(b ?? 0), led.drop);
    if (a !== undefined && b !== undefined && a - b - led.drop > tolerance) {
      result = analyze([...base, led], source.b);
      // Allow a picoamp of roundoff at the exact rated current.
      if (result.amps.get(led.id)! > 0.02 + 1e-12) {
        warn({ code: "Overcurrent", part: led.id, message: `${led.id} overcurrent: above the example LED's 20 mA limit.` });
      }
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

function analyze(branches: readonly Part[], ground: string) {
  // Only the source-connected island has a reference voltage. The remaining
  // passive islands carry no driven current. Never tie them to ground.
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

  // Modified nodal analysis. The first unknowns are node voltages. Each ideal
  // voltage constraint (including a closed switch) adds a branch current and
  // a row prescribing the voltage across its terminals.
  const size = nodes.size + active.filter((p) => p.kind !== "resistor").length;
  const rows = Array.from({ length: size }, () => new Float64Array(size + 1));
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
      const from = root(p.a);
      const to = root(p.b);
      if (from === to) {
        throw new IdealLoop(p.id);
      }
      parent.set(from, to);
      const i = nodes.size + currentIndex.size;
      currentIndex.set(p.id, i);
      add(a, i, 1);
      add(b, i, -1);
      add(i, a, 1);
      add(i, b, -1);
      rows[i]![size] = p.kind === "source" ? p.volts : p.kind === "led" ? p.drop : 0;
    }
  }
  const x = eliminate(rows);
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
}

/** Solve a small dense augmented matrix in place using partial pivoting. */
function eliminate(rows: Float64Array[]) {
  const n = rows.length;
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
    for (let i = col + 1; i < n; i++) {
      const row = rows[i]!;
      const factor = row[col]! / top[col]!;
      if (factor === 0) continue;
      for (let j = col + 1; j <= n; j++) row[j] = row[j]! - factor * top[j]!;
    }
  }
  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    const row = rows[i]!;
    let value = row[n]!;
    for (let j = i + 1; j < n; j++) value -= row[j]! * x[j]!;
    const answer = value / row[i]!;
    if (!Number.isFinite(answer)) throw new Error("Solution outside numerical range.");
    x[i] = answer === 0 ? 0 : answer;
  }
  return x;
}
