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

/** The digital solver skips supplies with missing connections. */
export function referenceSupply({ parts, connections }: Circuit, report: Report) {
  return parts.find(p => p.kind === "source" &&
    (!report.logic || (connections[p.id + ".a"] && connections[p.id + ".b"])));
}

/** Both instruments can touch a pin directly, or through a wire or hole.
 * A stub on an otherwise isolated IC pin keeps the solver's private net. */
export function pointNet(
  circuit: Circuit, report: Report, point: string, points: Readonly<Record<string, string>>,
) {
  const own = (record: object | undefined, id: string) => !!record && Object.hasOwn(record, id);
  const name = own(points, point) ? points[point]! : point;
  if (own(circuit.connections, point)) return circuit.connections[point];
  if (!own(circuit.connections, name) &&
    (own(report.logic?.pins, name) || own(report.measurements?.volts, "@" + name))) return "@" + name;
  return own(points, point) ? name : undefined;
}

export function voltageAt(report: Report, net: string | undefined) {
  const values = report.measurements?.volts;
  if (net === undefined || !values) return null;
  const v = Object.hasOwn(values, net) ? values[net] :
    Object.hasOwn(report.logic?.pins ?? {}, net) ? values["@" + net] : undefined;
  return v !== undefined && Number.isFinite(v) ? v : null;
}

/** Volts are red minus black. Branch current enters a. Positive watts are absorbed.
 * A voltage difference can be known even when both terminals float. */
export function measure(
  circuit: Circuit, report: Report, red: string, black: string, branch: string,
  points: Readonly<Record<string, string>> = {},
) {
  circuit = expandNetworks(circuit);
  const reading = report.measurements;
  function difference(positive: string, negative: string) {
    const left = pointNet(circuit, report, positive, points);
    const right = pointNet(circuit, report, negative, points);
    if (!reading || !left || !right) return null;
    const a = voltageAt(report, left), b = voltageAt(report, right);
    if (a !== null && b !== null) return Number.isFinite(a - b) ? a - b : null;
    // A floating island has no absolute voltage. Within it, a finite
    // resistor carrying 0 A still has 0 V across it by Ohm's law.
    const floating = (net: string) => report.diagnostics.some(d => d.code === "Floating" && d.net === net);
    if (!floating(left) || !floating(right)) return null;
    if (left === right) return 0;
    return circuit.parts.some(part => {
      if (part.kind !== "resistor" || reading.amps[part.id] !== 0) return false;
      const x = circuit.connections[part.id + ".a"], y = circuit.connections[part.id + ".b"];
      return x === left && y === right || x === right && y === left;
    }) ? 0 : null;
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
