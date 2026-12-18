import { netlist, type Circuit } from "./circuit.js";
import { expandNetworks } from "./network.js";
import { overloads, prepare, validateParts, type Part } from "./dc.js";
import { solveNonlinear } from "./nonlinear.js";

export type Sample = {
  readonly tick: number;
  readonly time: number;
  /** Voltage from a to b, keyed by component ID. */
  readonly volts: Readonly<Record<string, number>>;
  /** Stored inductor currents, positive from a to b. */
  readonly amps?: Readonly<Record<string, number>>;
  readonly overloads?: readonly string[];
};

// Conservative LC angular frequency estimate. Adding inverse component
// values allows for series capacitors and parallel inductors. It is a step
// selection heuristic, not a prediction of the circuit's actual resonance.
export function lcRate({ parts }: Circuit) {
  let inverseL = 0, inverseC = 0;
  for (const part of parts) {
    if (part.kind === "inductor") inverseL += 1 / part.henries;
    if (part.kind === "capacitor") inverseC += 1 / part.farads;
  }
  return inverseL && inverseC ? Math.sqrt(inverseL * inverseC) : 0;
}

/** Share the edge-alignment rule with the scope's time-base picker. */
export function pulseTicks(pulse: { period: number; duty: number }, dt: number) {
  const ticks = pulse.period / dt;
  const period = Math.round(ticks);
  const first = Math.round(ticks * pulse.duty);
  const tolerance = 32 * Number.EPSILON * ticks;
  if (period <= 1e9 && first >= 1 && first < period && Math.abs(ticks - period) <= tolerance &&
      Math.abs(ticks * pulse.duty - first) <= tolerance) return { period, first };
}

function waveform(source: Part & { kind: "source" }, dt: number) {
  const { volts, pulse, generator } = source;
  if (Math.abs(volts) > 1000 || (pulse && Math.abs(pulse.low) > 1000)) {
    throw new Error(`${source.id} needs supply levels between −1000 V and 1000 V.`);
  }
  if (generator) {
    const cycles = dt * generator.hz;
    if (cycles > 1 / 20 + Number.EPSILON) throw new Error(source.id + " needs at least 20 samples per cycle. Reduce the time step.");
    return (tick: number) => {
      const position = tick * cycles;
      // Snap near half cycles so a square wave changes at the exact tick.
      const edge = Math.round(2 * position) / 2;
      const phase = (Math.abs(position - edge) <= 4 * Number.EPSILON * position ? edge : position) % 1;
      const unit = generator.wave === "sine" ? Math.sin(2 * Math.PI * phase)
        : generator.wave === "triangle" ? 1 - 4 * Math.abs((phase + 0.25) % 1 - 0.5)
        : phase < 0.5 ? 1 : -1;
      return volts + generator.amplitude * unit;
    };
  }
  if (!pulse) return () => volts;
  // Do all subsequent phase arithmetic in ticks, even for decimal periods.
  const ticks = pulseTicks(pulse, dt);
  if (!ticks) {
    throw new Error(`${source.id} pulse high and low times must each span whole steps, up to 10⁹ steps per period.`);
  }
  return (tick: number) => tick % ticks.period < ticks.first ? volts : pulse.low;
}

/** Start with tick zero, or append only new samples after a pause or switch change. */
export function simulate(circuit: Circuit, dt: number, steps: number, previous?: Sample): readonly Sample[] {
  if (!Number.isFinite(dt) || dt < 1e-9 || dt > 1) throw new Error("Time step must be from 1 ns to 1 s.");
  if (!Number.isInteger(steps) || steps < 0 || steps > 10_000) {
    throw new Error("Choose a whole number of steps from 0 to 10000.");
  }
  circuit = expandNetworks(circuit);
  if (circuit.parts.length > 32) throw new Error("Transient mode supports up to 32 parts.");
  const parts = netlist(circuit);
  const { source, led, nonlinear } = validateParts(parts);
  if (led && !nonlinear) throw new Error(`RC mode does not support LEDs. Remove ${led.id}.`);
  const capacitors = parts.filter(p => p.kind === "capacitor");
  const inductors = parts.filter(p => p.kind === "inductor");
  if (!capacitors.length && !inductors.length && !nonlinear && !source.generator) throw new Error("Add a capacitor for transient mode.");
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
      parts.some(p => !Number.isFinite(previous.volts?.[p.id])) ||
      inductors.some(p => !Number.isFinite(previous.amps?.[p.id])))) {
    throw new Error("Previous sample does not match the time step or circuit. Reset the trace.");
  }

  if (nonlinear) return semiconductorTrace(parts, dt, steps, previous);
  const supply = waveform(source, dt);
  const conducting = parts.filter(p => p.kind !== "capacitor" && (p.kind !== "switch" || p.closed));
  const branches = [...conducting, ...capacitors];
  const instant = prepare(branches, source.b, 0, true);
  const smooth = source.generator && source.generator.wave !== "square";
  // Backward Euler damps a resonant LC loop noticeably. With a smooth
  // drive solve at the midpoint and reflect the stored state about it
  // (trapezoidal integration). Use backward Euler for discontinuities.
  const midpoint = smooth && inductors.length > 0;
  // Limit the phase advance per trapezoid to about 1/64 radian. A slow
  // generator can excite an LC oscillation much faster than its own cycle.
  const substeps = midpoint ? Math.max(1, Math.ceil(dt * lcRate(circuit) * 64)) : 1;
  if (substeps > 256) {
    if (lcRate(circuit) * 1e-9 > 4) throw new Error("Even the minimum 1 ns step cannot resolve the LC transient. Increase L or C.");
    throw new Error("This time step cannot resolve the LC transient. Reduce the time step or choose a shorter time per division.");
  }
  const advance = prepare(branches, source.b, midpoint ? dt / (2 * substeps) : dt);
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
    const volts = read(instant(level, held, amps).volts);
    // Reuse the exact capacitor state, avoiding a subtraction roundoff
    // every time a caller pauses and resumes between integration steps.
    for (const p of capacitors) volts[p.id] = held ? held[p.id]! : p.initial;
    return volts;
  }

  const samples: Sample[] = [];
  let tick = previous?.tick ?? 0;
  let level = supply(tick);
  let amps = inductors.length ? Object.fromEntries(inductors.map(p => [p.id, previous?.amps?.[p.id] ?? 0])) : undefined;
  let volts = atEdge(level, previous?.volts);
  if (!previous) samples.push({ tick, time: 0, volts, ...(amps && { amps }) });
  for (let i = 0; i < steps; i++) {
    // Integrate the interval just finished. At an edge, only the supply
    // and resistive network respond immediately. Capacitor voltages hold.
    const next = supply(++tick);
    if (midpoint) {
      // Each published sample owns its state, including after JSON resume.
      const held = { ...volts };
      const currents = { ...amps };
      for (let j = 1; j <= substeps; j++) {
        const end = j === substeps ? next : supply(tick - 1 + j / substeps);
        const result = advance((level + end) / 2, held, currents);
        for (const p of capacitors) {
          const v = result.volts.get(p.a)! - result.volts.get(p.b)!;
          held[p.id] = 2 * v - held[p.id]!;
        }
        for (const p of inductors) currents[p.id] = 2 * result.amps.get(p.id)! - currents[p.id]!;
        level = end;
      }
      amps = currents;
      volts = atEdge(next, held);
    } else {
      const result = advance(smooth ? next : level, volts, amps);
      const values = read(result.volts);
      if (amps) amps = Object.fromEntries(inductors.map(p => [p.id, result.amps.get(p.id)!]));
      volts = !smooth && next !== level ? atEdge(next, values) : values;
    }
    level = next;
    samples.push({ tick, time: tick * dt, volts, ...(amps && { amps }) });
  }
  return samples;
}

/** A pulse edge first advances the stored charge under the old drive, then
 * re-solves at unchanged capacitor voltages with the new source levels. */
function semiconductorTrace(parts: readonly Part[], dt: number, steps: number, previous?: Sample) {
  const sources = parts.filter(p => p.kind === "source").map(p => ({
    id: p.id, level: waveform(p, dt), smooth: p.generator && p.generator.wave !== "square",
  }));
  const caps = parts.filter(p => p.kind === "capacitor");
  function read(tick: number, step: number, state?: Sample["volts"]) {
    const drive = new Map(sources.map(s => [s.id, s.level(step && s.smooth ? tick + 1 : tick)]));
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
    if (sources.some(s => (!caps.length || !s.smooth) && s.level(tick - 1) !== s.level(tick))) {
      point = read(tick, 0, point.volts);
    }
    samples.push({ tick, time: tick * dt, ...point });
  }
  return samples;
}
