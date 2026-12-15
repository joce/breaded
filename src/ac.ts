import { netlist, type Circuit } from "./circuit.js";
import { expandNetworks } from "./network.js";
import { IdealLoop, validateParts, type Part } from "./dc.js";

type Complex = readonly [real: number, imaginary: number];
const zero: Complex = [0, 0];
const magnitude = ([x, y]: Complex) => Math.hypot(x, y);
const times = ([a, b]: Complex, [c, d]: Complex): Complex => [a * c - b * d, a * d + b * c];
const add = ([a, b]: Complex, [c, d]: Complex, sign = 1): Complex => [a + sign * c, b + sign * d];
function divide([a, b]: Complex, [c, d]: Complex): Complex {
  const scale = c * c + d * d;
  return [(a * c + b * d) / scale, (b * c - a * d) / scale];
}

/** Solve the augmented, dimensionless loop equations with partial pivoting. */
function solve(rows: Complex[][], hz: number) {
  const n = rows.length;
  for (let i = 0; i < n; i++) {
    let pivot = i;
    for (let j = i + 1; j < n; j++) {
      if (magnitude(rows[j]![i]!) > magnitude(rows[pivot]![i]!)) pivot = j;
    }
    const top = rows[pivot]!;
    // The diagonal starts at one before adding the return path. An ideal
    // lossless resonance can cancel it to within a few rounding errors.
    if (magnitude(top[i]!) <= 64 * Number.EPSILON) {
      throw new Error(`Singular AC circuit at ${hz} Hz. Add series resistance to damp ideal resonance.`);
    }
    rows[pivot] = rows[i]!;
    rows[i] = top;
    for (let j = i + 1; j < n; j++) {
      const row = rows[j]!;
      if (magnitude(row[i]!) === 0) continue;
      const multiplier = divide(row[i]!, top[i]!);
      for (let k = i + 1; k <= n; k++) row[k] = add(row[k]!, times(multiplier, top[k]!), -1);
    }
  }
  const result: Complex[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const row = rows[i]!;
    let rhs = row[n]!;
    for (let j = i + 1; j < n; j++) rhs = add(rhs, times(row[j]!, result[j]!), -1);
    result[i] = divide(rhs, row[i]!);
    if (!Number.isFinite(magnitude(result[i]!))) throw new Error(`AC solution outside numerical range at ${hz} Hz.`);
  }
  return result;
}

function impedance(part: Part, omega: number): Complex {
  switch (part.kind) {
    case "resistor": return [part.ohms, 0];
    case "inductor": return [0, omega * part.henries];
    case "capacitor": return [0, -1 / (omega * part.farads)];
    case "source":
    case "switch": return zero;
    default: throw new Error(`AC analysis needs linear parts. Remove ${part.id}.`);
  }
}

type Edge = { part: Part; z: Complex };
type Path = Map<Edge, number>; // +1 traverses the part from a to b, −1 from b to a.

function transfer(parts: Part[], source: Part, probe: Part, nets: Set<string>, hz: number): Complex {
  const tree = new Map<string, Edge[]>([...nets].map(net => [net, []]));
  function path(a: string, b: string, previous?: Edge): Path | undefined {
    if (a === b) return new Map();
    for (const edge of tree.get(a)!) {
      if (edge === previous) continue;
      const forward = edge.part.a === a;
      const rest = path(forward ? edge.part.b : edge.part.a, b, edge);
      if (rest) return rest.set(edge, forward ? 1 : -1);
    }
    return undefined;
  }

  // A minimum-impedance spanning tree puts the source and closed switches
  // first. Each remaining branch (chord) closes one independent loop, with
  // no larger impedance on its return path. This avoids losing tiny drops
  // by subtracting nearly equal node voltages in a wide sweep.
  const edges = parts.filter(p => p.kind !== "switch" || p.closed)
    .map(part => ({ part, z: impedance(part, 2 * Math.PI * hz) }))
    .sort((a, b) => magnitude(a.z) - magnitude(b.z));
  const loops: { chord: Edge; route: Path }[] = [];
  for (const edge of edges) {
    const { a, b, id } = edge.part;
    const route = path(a, b);
    if (route) {
      if (edge.part.kind === "source" || edge.part.kind === "switch") throw new IdealLoop(id);
      loops.push({ chord: edge, route });
    } else {
      tree.get(a)!.push(edge);
      tree.get(b)!.push(edge);
    }
  }
  for (const net of nets) {
    if (!path(net, source.b)) throw new Error(`Floating net ${net}. Connect it to the supply circuit.`);
  }

  // Each loop current is Vchord/Zchord and returns along the tree in
  // reverse. Sum the signed shared impedances to get the drop on any
  // route. Equating each chord voltage to its tree drop enforces KVL.
  function equation(route: Path) {
    const row = loops.map(({ chord, route: other }) => {
      let shared = zero;
      for (const [edge, sign] of route) {
        shared = add(shared, edge.z, sign * (other.get(edge) ?? 0));
      }
      return divide(shared, chord.z);
    });
    let supply = 0;
    for (const [edge, sign] of route) if (edge.part === source) supply = sign;
    row.push([supply, 0]);
    return row;
  }
  const rows = loops.map(({ route }, i) => {
    const row = equation(route);
    // L and C cancel at resonance. Keep the resistance term even when
    // reactance cancellation reaches floating-point precision.
    const [re, im] = row[i]!;
    row[i] = [Math.abs(1 + re) <= 8 * Number.EPSILON ? 0 : 1 + re, im];
    return row;
  });
  const values = solve(rows, hz);
  const row = equation(path(probe.a, probe.b)!);
  let drop = row[values.length]!;
  let scale = magnitude(drop);
  for (let i = 0; i < values.length; i++) {
    const term = times(row[i]!, values[i]!);
    drop = add(drop, term, -1);
    scale += magnitude(term);
  }
  const index = loops.findIndex(loop => loop.chord.part === probe);
  const voltage = index < 0 ? drop : values[index]!;
  // A balanced bridge has no phase. Discard cancellation noise relative
  // to the actual terms, preserving tiny signals from simple attenuation.
  return magnitude(voltage) < 32 * Number.EPSILON * scale ? zero : voltage;
}

/** Sinusoidal steady state, relative to a unit input. Ignore DC bias and
 * startup history. Use a 1 V peak test signal for DC and pulse supplies. */
export function frequencyResponse(circuit: Circuit, output: string, start: number, stop: number, count: number) {
  if (!Number.isFinite(start) || !Number.isFinite(stop) || start < 0.1 || stop > 1e6 || start > stop) {
    throw new Error("Choose increasing AC frequencies from 0.1 Hz to 1 MHz.");
  }
  if (!Number.isInteger(count) || (start === stop ? count !== 1 : count < 2 || count > 401)) {
    throw new Error("Choose 2 to 401 sweep points or 1 point for a single frequency.");
  }
  circuit = expandNetworks(circuit);
  if (circuit.parts.length > 32) throw new Error("AC mode supports up to 32 parts.");
  const parts = netlist(circuit);
  const { source, nets } = validateParts(parts);
  const probe = parts.find(part => part.id === output);
  if (!probe) throw new Error(`Unknown AC output component ${output}.`);
  for (const p of parts) {
    if (p.kind === "resistor" && (p.ohms < 1 || p.ohms > 1e9)) {
      throw new Error(`${p.id} needs a resistance from 1 Ω to 1 GΩ.`);
    }
    if (p.kind === "capacitor" && (p.farads < 1e-12 || p.farads > 1)) {
      throw new Error(`${p.id} needs a capacitance from 1 pF to 1 F.`);
    }
  }
  const amplitude = source.generator?.amplitude ?? 1;
  const points = Array.from({ length: count }, (_, i) => {
    const hz = i === 0 ? start : i === count - 1 ? stop : start * (stop / start) ** (i / (count - 1));
    const [re, im] = transfer(parts, source, probe, nets, hz);
    const gain = Math.hypot(re, im);
    const volts = gain * amplitude;
    if (!Number.isFinite(volts)) throw new Error(`AC voltage outside numerical range at ${hz} Hz.`);
    const db = gain === 0 ? null : 20 * Math.log10(gain);
    const phase = gain === 0 ? null : Math.atan2(im || 0, re) * 180 / Math.PI;
    return { hz, gain, db, phase, volts };
  });
  return { input: source.id, output, points };
}
