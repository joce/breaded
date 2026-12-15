import { Schema } from "effect";
import type { Circuit, Report } from "./circuit.js";
import { expandNetworks } from "./network.js";

export const Meter = Schema.Struct({
  open: Schema.Boolean, red: Schema.String, black: Schema.String, branch: Schema.String,
  picking: Schema.Literals(["red", "black", ""]),
});
export type Meter = typeof Meter.Type;
export const idleMeter = (): Meter => ({ open: false, red: "", black: "", branch: "", picking: "" });

export function defaultMeter(circuit: Circuit, selected: string): Meter {
  const source = circuit.parts.find(p => p.kind === "source") ?? circuit.parts.find(p => p.kind !== "ic");
  const branch = circuit.parts.find(p => p.id === selected && p.kind !== "ic") ?? circuit.parts.find(p => p.kind === "resistor") ?? source;
  return { ...idleMeter(), open: true, red: source ? source.id + ".a" : "",
    black: source ? source.id + ".b" : "", branch: branch?.id ?? "" };
}

export function clip(meter: Meter, id: string): Meter {
  return meter.picking ? { ...meter, [meter.picking]: id, picking: "" } : meter;
}

/** Volts are red minus black. Branch current enters a. Positive watts are absorbed.
 * A floating terminal has no voltage reading even when the branch current is zero. */
export function measure(
  circuit: Circuit, report: Report, red: string, black: string, branch: string,
  points: Readonly<Record<string, string>> = {},
) {
  circuit = expandNetworks(circuit);
  const reading = report.measurements;
  function potential(point: string) {
    const net = Object.hasOwn(circuit.connections, point) ? circuit.connections[point]
      : reading && Object.hasOwn(reading.volts, "@" + point) ? "@" + point
      : Object.hasOwn(points, point) ? points[point] : undefined;
    if (!reading || net === undefined || !Object.hasOwn(reading.volts, net)) return null;
    return reading.volts[net] ?? null;
  }
  function difference(positive: string, negative: string) {
    const a = potential(positive), b = potential(negative);
    return a === null || b === null || !Number.isFinite(a - b) ? null : a - b;
  }
  const volts = difference(red, black);
  const amps = reading && Object.hasOwn(reading.amps, branch) ? reading.amps[branch] ?? null : null;
  const drop = difference(branch + ".a", branch + ".b");
  const npn = circuit.parts.some(p => p.id === branch && p.kind === "npn");
  const base = npn ? difference(branch + ".base", branch + ".b") : 0;
  const bias = npn ? reading?.amps[branch + ".base"] : 0;
  const power = drop === null || amps === null || base === null || bias === undefined ? NaN : drop * amps + base * bias;
  const watts = Number.isFinite(power) ? power || 0 : null;
  return { red, black, branch, volts, amps, watts };
}
