import type { Part } from "./dc.js";
import { timerEdges, type Timer } from "./timer.js";

export type Capacitor = Extract<Part, { kind: "capacitor" }>;
export type Oscillator = {
  timer: Timer;
  capacitor: Capacitor;
  bypass: Capacitor | undefined;
  pin: string;
  net: string;
};

// The analytic waveform requires the unloaded timing network in TI
// SLFS022K fig. 6-5. Match physical connections after merging switches.
export function oscillator(
  id: string, volts: number, net: (pin: string) => string,
  components: readonly Part[], contacts: readonly { pin: string }[],
): Oscillator {
  const pin = (n: number) => net(id + "." + n);
  const ground = pin(1), timing = pin(2), reset = pin(4), control = pin(5), discharge = pin(7), vcc = pin(8);
  if (reset !== ground && reset !== vcc) {
    throw new Error(`Wire ${id}.4 (RESET) to pin 8 to run, or to pin 1 to hold OUT low.`);
  }
  if (timing !== pin(6)) throw new Error(`Join ${id}.2 (TRIG) to ${id}.6 (THRES).`);
  const internal = new Set([timing, control, discharge]);
  if (internal.size !== 3 || internal.has(vcc) || internal.has(ground)) {
    throw new Error(`Keep ${id} pins 2 + 6, 5 and 7 on three separate strips away from the supply rails.`);
  }
  const own = new Set([2, 5, 6, 7].map(n => id + "." + n));
  for (const { pin } of contacts) {
    if (!own.has(pin) && internal.has(net(pin))) {
      throw new Error(`Disconnect ${pin} from ${id}’s timing network. Use pin 3 for the clock signal.`);
    }
  }
  const attached = components.filter(p => internal.has(p.a) || internal.has(p.b));
  const between = (part: Part, a: string, b: string) =>
    (part.a === a && part.b === b) || (part.a === b && part.b === a);
  const resistance = (a: string, b: string, pins: string) => {
    const r = attached.filter(p => p.kind === "resistor" && between(p, a, b));
    if (r.length !== 1 || r[0]?.kind !== "resistor") {
      throw new Error(`Connect one resistor between ${id} pins ${pins}.`);
    }
    return r[0].ohms;
  };
  const ra = resistance(vcc, discharge, "8 and 7");
  const rb = resistance(discharge, timing, "7 and 6");
  const caps = attached.filter(p => p.kind === "capacitor");
  const capacitor = caps.find(p => between(p, timing, ground));
  if (!capacitor) throw new Error(`Connect a timing capacitor between ${id}.6 and ground (pin 1).`);
  const bypass = caps.find(p => between(p, control, ground));
  if (attached.length !== (bypass ? 4 : 3)) {
    throw new Error(`Remove extra loads on ${id} pins 2, 6 and 7. Leave pin 5 open or bypass it with one capacitor to ground.`);
  }
  const initial = capacitor.a === timing ? capacitor.initial : -capacitor.initial;
  const timer = { id, ra, rb, farads: capacitor.farads, initial, volts, reset: reset === ground };
  timerEdges(timer, 0); // Check frequency and initial conditions even for a DC inspection.
  return { timer, capacitor, bypass, pin: id + ".3", net: pin(3) };
}
