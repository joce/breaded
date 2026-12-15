import { netlist, type Circuit } from "./circuit.js";
import { overloads, prepare, validateParts, type Part } from "./dc.js";
import { solveNonlinear } from "./nonlinear.js";

export type Sample = {
  readonly tick: number;
  readonly time: number;
  /** Voltage from a to b, keyed by component ID. */
  readonly volts: Readonly<Record<string, number>>;
  readonly overloads?: readonly string[];
};

function waveform(source: Part & { kind: "source" }, dt: number) {
  const { volts, pulse } = source;
  if (Math.abs(volts) > 1000 || (pulse && Math.abs(pulse.low) > 1000)) {
    throw new Error(`${source.id} needs supply levels between −1000 V and 1000 V.`);
  }
  if (!pulse) return () => volts;
  // Do all subsequent phase arithmetic in ticks, even for decimal periods.
  const ticks = pulse.period / dt;
  const period = Math.round(ticks);
  const high = Math.round(ticks * pulse.duty);
  const tolerance = 32 * Number.EPSILON * ticks;
  if (period > 1e9 || high < 1 || high >= period || Math.abs(ticks - period) > tolerance ||
      Math.abs(ticks * pulse.duty - high) > tolerance) {
    throw new Error(`${source.id} pulse high and low times must each span whole steps, up to 10⁹ steps per period.`);
  }
  return (tick: number) => tick % period < high ? volts : pulse.low;
}

/** Start with tick zero, or append only new samples after a pause or switch change. */
export function simulate(circuit: Circuit, dt: number, steps: number, previous?: Sample): readonly Sample[] {
  if (!Number.isFinite(dt) || dt < 1e-9 || dt > 1) throw new Error("Time step must be from 1 ns to 1 s.");
  if (!Number.isInteger(steps) || steps < 0 || steps > 10_000) {
    throw new Error("Choose a whole number of steps from 0 to 10000.");
  }
  if (circuit.parts.length > 32) throw new Error("Transient mode supports up to 32 parts.");
  const parts = netlist(circuit);
  const { source, led, nonlinear } = validateParts(parts);
  if (led && !nonlinear) throw new Error(`RC mode does not support LEDs. Remove ${led.id}.`);
  const capacitors = parts.filter(p => p.kind === "capacitor");
  if (!capacitors.length && !nonlinear) throw new Error("Add a capacitor for transient mode.");
  for (const part of parts) {
    if (part.kind === "resistor" && (part.ohms < 1 || part.ohms > 1e9)) {
      throw new Error(`${part.id} needs a resistance from 1 Ω to 1 GΩ.`);
    }
    if (part.kind === "capacitor") {
      if (part.farads < 1e-12 || part.farads > 1) throw new Error(`${part.id} needs a capacitance from 1 pF to 1 F.`);
      if (Math.abs(part.initial) > 1000) throw new Error(`${part.id} needs an initial voltage between −1000 V and 1000 V.`);
    }
  }
  if (previous && (!Number.isSafeInteger(previous.tick) || previous.tick < 0 ||
      !Number.isSafeInteger(previous.tick + steps) || previous.time !== previous.tick * dt ||
      parts.some(p => !Number.isFinite(previous.volts?.[p.id])))) {
    throw new Error("Previous sample does not match the time step or circuit. Reset the trace.");
  }

  if (nonlinear) return semiconductorTrace(parts, dt, steps, previous);
  const supply = waveform(source, dt);
  const conducting = parts.filter(p => p.kind !== "capacitor" && (p.kind !== "switch" || p.closed));
  const branches = [...conducting, ...capacitors];
  const instant = prepare(branches, source.b, 0);
  const advance = prepare(branches, source.b, dt);
  function read(nets: ReadonlyMap<string, number>) {
    return Object.fromEntries(parts.map(p => {
      const a = nets.get(p.a);
      const b = nets.get(p.b);
      if (a === undefined || b === undefined) {
        throw new Error(`Floating net ${a === undefined ? p.a : p.b} at ${p.id}. Connect it to the supply circuit.`);
      }
      if (!Number.isFinite(a - b)) throw new Error(`Voltage at ${p.id} outside numerical range.`);
      return [p.id, a - b] as const;
    }));
  }
  function atEdge(level: number, held?: Sample["volts"]) {
    const volts = read(instant(level, held).volts);
    // Reuse the exact capacitor state, avoiding a subtraction roundoff
    // every time a caller pauses and resumes between integration steps.
    for (const p of capacitors) volts[p.id] = held ? held[p.id]! : p.initial;
    return volts;
  }

  const samples: Sample[] = [];
  let tick = previous?.tick ?? 0;
  let level = supply(tick);
  let volts = atEdge(level, previous?.volts);
  if (!previous) samples.push({ tick, time: 0, volts });
  for (let i = 0; i < steps; i++) {
    // Integrate the interval just finished. At an edge, only the supply
    // and resistive network respond immediately. Capacitor voltages hold.
    volts = read(advance(level, volts).volts);
    const next = supply(++tick);
    if (next !== level) {
      volts = atEdge(next, volts);
      level = next;
    }
    samples.push({ tick, time: tick * dt, volts });
  }
  return samples;
}

/** A pulse edge first advances the stored charge under the old drive, then
 * re-solves at unchanged capacitor voltages with the new source levels. */
function semiconductorTrace(parts: readonly Part[], dt: number, steps: number, previous?: Sample) {
  const sources = parts.filter(p => p.kind === "source").map(p => ({ id: p.id, level: waveform(p, dt) }));
  const caps = parts.filter(p => p.kind === "capacitor");
  function read(tick: number, step: number, state?: Sample["volts"]) {
    const drive = new Map(sources.map(s => [s.id, s.level(tick)]));
    const driven = parts.map(p => p.kind === "source" ? { ...p, volts: drive.get(p.id)! } : p);
    const result = solveNonlinear(driven, { dt: step, ...(state ? { previous: state } : {}) });
    const { volts } = result;
    const warnings = overloads(parts, result).map(issue => issue.part);
    const values = Object.fromEntries(parts.map(p => {
      const value = volts[p.a]! - volts[p.b]!;
      if (!Number.isFinite(value)) throw new Error("No voltage across " + p.id + ". Check its return path.");
      return [p.id, value];
    }));
    if (!step) for (const p of caps) values[p.id] = state ? state[p.id]! : p.initial;
    return { volts: values, ...(warnings.length ? { overloads: warnings } : {}) };
  }
  let tick = previous?.tick ?? 0;
  let point = read(tick, 0, previous?.volts);
  const samples: Sample[] = previous ? [] : [{ tick, time: tick * dt, ...point }];
  for (let i = 0; i < steps; i++) {
    if (caps.length) point = read(tick, dt, point.volts);
    tick++;
    if (sources.some(s => s.level(tick - 1) !== s.level(tick))) point = read(tick, 0, point.volts);
    samples.push({ tick, time: tick * dt, ...point });
  }
  return samples;
}
