export type Timer = {
  id: string; ra: number; rb: number; farads: number; initial: number; volts: number; reset: boolean;
};
export type Manual = {
  target: string; presses: readonly number[]; bounce: boolean; debounce: boolean;
};
type Edge = { time: number; value: "0" | "1" };
const ms = 1_000_000;

// TI SLFS022K §6.3.2. From Vcc/3 to 2 Vcc/3 the remaining distance to
// Vcc halves. On discharge the capacitor voltage itself halves.
export function timing(t: Timer) {
  const { ra, rb, farads, volts, initial, id } = t;
  if (![ra, rb, farads, volts].every(x => Number.isFinite(x) && x > 0)) {
    throw new Error(`${id} needs positive resistances, capacitance and supply voltage.`);
  }
  if (!(initial >= 0 && initial <= volts)) {
    throw new Error(`${id} needs a capacitor voltage between 0 and ${volts} V at startup.`);
  }
  const high = Math.LN2 * (ra + rb) * farads * 1e9;
  const low = Math.LN2 * rb * farads * 1e9;
  const period = high + low;
  if (period < 10_000 * (1 - 8 * Number.EPSILON)) {
    throw new Error(`${id} exceeds 100 kHz. Increase the timing resistance or capacitance.`);
  }
  if (low < 1 || !(period <= Number.MAX_SAFE_INTEGER)) {
    throw new Error(`${id} needs a representable period and at least 1 ns in each phase.`);
  }
  return { high, low, period, duty: high / period };
}

// A discharged capacitor takes longer on the very first charge. Once it
// reaches the lower threshold on discharge, whole cycles repeat from there.
function startup(t: Timer) {
  const { high, low, period } = timing(t);
  const third = t.volts / 3;
  const charging = t.initial < 2 * third;
  const fall = charging ? high / Math.LN2 * Math.log1p((2 * third - t.initial) / third) : 0;
  const rise = charging ? fall + low : low / Math.LN2 * Math.log(t.initial / third);
  if (!(rise <= Number.MAX_SAFE_INTEGER)) throw new Error(`${t.id} takes too long to start. Reduce R or C.`);
  return { high, low, period, fall, rise, third };
}

/** Continuous capacitor reading in volts at a cursor time in ns. The
 * analyzer's manual clock replaces OUT alone, leaving this waveform intact. */
export function capacitorVoltage(t: Timer, time: number) {
  if (!(time >= 0 && time <= Number.MAX_SAFE_INTEGER)) throw new Error("Invalid timer cursor time.");
  const { high, low, period, fall, rise, third } = startup(t);
  const charge = (start: number, dt: number) => start - (t.volts - start) * Math.expm1(-dt * Math.LN2 / high);
  const discharge = (start: number, dt: number) => start * Math.exp(-dt * Math.LN2 / low);
  if (t.reset) return discharge(t.initial, time);
  if (time < fall) return charge(t.initial, time);
  if (time < rise) return discharge(fall ? 2 * third : t.initial, time - fall);
  const phase = (time - rise) % period;
  return phase < high ? charge(third, phase) : discharge(2 * third, phase - high);
}

function button(m: Manual, add: (time: number, value: Edge["value"]) => void) {
  // Keep a transition only if the contact stays there for the full window.
  // Each new bounce before the deadline replaces the pending transition.
  let pending: Edge | undefined;
  function flush(time: number) {
    if (pending && pending.time <= time) add(pending.time, pending.value);
  }
  const offsets = m.bounce ? [0, 0.25, 0.5, 1, 1.5] : [0];
  let previous = -Infinity;
  for (const press of m.presses) {
    if (!Number.isSafeInteger(press) || press <= 0 || press - previous < 20 * ms ||
        press > Number.MAX_SAFE_INTEGER - 15 * ms) {
      throw new Error("Use positive whole nanoseconds for presses, at least 20 ms apart with room for release.");
    }
    previous = press;
    for (const release of [false, true]) {
      let value: Edge["value"] = release ? "0" : "1";
      for (const offset of offsets) {
        const time = press + ((release ? 10 : 0) + offset) * ms;
        if (m.debounce) {
          flush(time);
          pending = { time: time + 3 * ms, value };
        } else add(time, value);
        value = value === "0" ? "1" : "0";
      }
    }
  }
  flush(Infinity);
}

/** Inclusive through until. Round each absolute edge once so that even
 * a fractional-nanosecond period stays in phase over many cycles. */
export function timerEdges(t: Timer, until: number, manual?: Manual): Edge[] {
  if (!Number.isSafeInteger(until) || until < 0) throw new Error("Use a nonnegative whole number of nanoseconds.");
  const { high, period, fall, rise } = startup(t);
  if (t.reset) return [{ time: 0, value: "0" }];
  const edges: Edge[] = [];
  function add(time: number, value: Edge["value"]) {
    if (time > until || edges.at(-1)?.value === value) return;
    if (edges.length >= 4096) throw new Error(`Too many edges on ${t.id}. Shorten the logic trace.`);
    if (edges.length && time <= edges.at(-1)!.time) throw new Error(`Cannot resolve ${t.id} edges to whole ns.`);
    edges.push({ time, value });
  }
  if (manual?.target === t.id) {
    add(0, "0");
    button(manual, add);
  } else {
    if (Math.round(fall) > 0) add(0, "1");
    add(Math.round(fall), "0");
    for (let cycle = 0; ; cycle++) {
      const start = rise + cycle * period;
      if (Math.round(start) > until) break;
      add(Math.round(start), "1");
      add(Math.round(start + high), "0");
    }
  }
  return edges;
}
