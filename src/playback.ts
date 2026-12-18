import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import type { Circuit } from "./circuit.js";
import { lcRate, pulseTicks, simulate } from "./transient.js";
import { expandNetworks } from "./network.js";

const sample = Schema.Struct({
  tick: Schema.Int, time: Schema.Finite, volts: Schema.Record(Schema.String, Schema.Finite),
  amps: Schema.optionalKey(Schema.Record(Schema.String, Schema.Finite)),
  overloads: Schema.optionalKey(Schema.Array(Schema.String)),
});
const change = Schema.Struct({ tick: Schema.Int, id: Schema.String, closed: Schema.Boolean });
export const Screen = Schema.Struct({
  open: Schema.Boolean, running: Schema.Boolean, error: Schema.String,
  dt: Schema.Finite, speed: Schema.Finite, fraction: Schema.Finite,
  samples: Schema.Array(sample), switches: Schema.Array(change),
  trace: Schema.String, a: Schema.Int, b: Schema.Int,
});
export type Screen = typeof Screen.Type;
export const Control = UiSchema.TaggedEnum({
  Open: {}, Close: {}, Run: {}, Step: {}, Reset: {}, Export: {},
  Frame: { ms: Schema.Finite }, Speed: { speed: Schema.Finite }, Timebase: { dt: Schema.Finite },
  Trace: { id: Schema.String }, Toggle: { id: Schema.String },
  Cursor: { name: Schema.Literals(["a", "b"]), tick: Schema.Int },
});
export type Control = typeof Control.Type;

export const sweep = 1000;
export const idle: Screen = {
  open: false, running: false, error: "", dt: 0.001, speed: 1, fraction: 0, trace: "",
  samples: [], switches: [], a: 100, b: 500,
};

export const presetSteps = [0.0001, 0.001, 0.01, 0.1, 1, 5, 10, 25, 50, 100, 250, 500, 1000, 5000, 10000]
  .map(ms => ms / 100000);

/** Keep the old scale if compatible. Otherwise fit complete pulse periods
 * on screen, preferring one cycle per division, without rounding edges. */
export function compatibleStep(circuit: Circuit) {
  circuit = expandNetworks(circuit);
  const hz = Math.max(...circuit.parts.map(p => p.kind === "source" && p.generator ? p.generator.hz : 0));
  const pulses = circuit.parts.flatMap(p => p.kind === "source" && p.pulse ? [p.pulse] : []);
  const preferred = hz > 0 ? Math.max(1e-9, Math.min(1 / (100 * hz), 0.25 / lcRate(circuit)))
    : circuit.parts.some(p => p.kind === "inductor") || pulses.some(p => p.period <= 0.01) ? 0.00001 : idle.dt;
  const fits = (dt: number) => dt >= 1e-9 && dt <= 1 && hz * dt <= 0.05 + Number.EPSILON &&
    pulses.every(p => pulseTicks(p, dt));
  if (fits(preferred)) return preferred;
  const shortest = Math.min(...pulses.map(p => p.period));
  for (let n = 100; n <= sweep; n++) if (fits(shortest / n)) return shortest / n;
  for (let n = 99; n >= 2; n--) if (fits(shortest / n)) return shortest / n;
  // With a very short duty cycle, show as much of the period as possible.
  return presetSteps.findLast(fits);
}

export function timeStep(circuit: Circuit) {
  return compatibleStep(circuit) ?? idle.dt;
}

export function switched(circuit: Circuit, m: Screen) {
  if (!m.switches.length) return circuit;
  const states = new Map(m.switches.map(s => [s.id, s.closed]));
  return { ...circuit, parts: circuit.parts.map(p => p.kind === "switch" && states.has(p.id)
    ? { ...p, closed: states.get(p.id)! } : p) };
}

function advance(circuit: Circuit, m: Screen, steps: number): Screen {
  try {
    const samples = [...m.samples, ...simulate(switched(circuit, m), m.dt, steps, m.samples.at(-1))];
    return { ...m, samples, running: m.running && samples.length <= sweep };
  } catch (error) {
    return { ...m, running: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Every sweep has 10 divisions of 100 samples. Wall time selects a batch
 * size only. The integrator always sees the same fixed simulated interval. */
export function playback(circuit: Circuit, m: Screen, action: Control): Screen {
  circuit = expandNetworks(circuit);
  const tick = m.samples.at(-1)?.tick ?? 0;
  switch (action._tag) {
    case "Open": return advance(circuit, {
      ...idle, open: true, dt: timeStep(circuit),
      trace: (circuit.parts.find(p => p.kind === "capacitor") ??
        circuit.parts.find(p => p.kind === "npn") ?? circuit.parts.find(p => p.kind === "resistor") ??
        circuit.parts.find(p => p.kind !== "source") ?? circuit.parts[0])?.id ?? "",
    }, 0);
    case "Close": return idle;
    case "Reset": case "Timebase": return advance(circuit, {
      ...idle, open: true, speed: m.speed, trace: m.trace, dt: action._tag === "Timebase" ? action.dt : m.dt,
    }, 0);
    case "Trace": return { ...m, trace: action.id };
    case "Speed": return { ...m, speed: action.speed };
    case "Cursor": return { ...m, [action.name]: Math.max(0, Math.min(sweep, action.tick)) };
    case "Export": return m;
    case "Run": return !m.open || m.error || tick >= sweep ? m : { ...m, running: !m.running };
    case "Step": return !m.open || m.error || tick >= sweep ? m : advance(circuit, { ...m, running: false, fraction: 0 }, 1);
    case "Toggle": {
      const p = switched(circuit, m).parts.find(p => p.id === action.id);
      if (p?.kind !== "switch" || tick >= sweep || m.error) return m;
      // The switch command applies to the next interval. Coalesce repeated clicks at this tick.
      const switches = m.switches.filter(s => s.tick !== tick || s.id !== p.id);
      return { ...m, switches: [...switches, { tick, id: action.id, closed: !p.closed }] };
    }
    case "Frame": {
      if (!m.running || action.ms <= 0) return m;
      const exact = Math.min(sweep - tick, m.fraction + action.ms * m.speed / 5);
      const steps = Math.floor(exact + 1e-10);
      const next = { ...m, fraction: exact - steps };
      return steps ? advance(circuit, next, steps) : next;
    }
  }
}
