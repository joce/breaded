import type { Circuit, Report } from "./circuit.js";
import { ttl, wiring } from "./digital.js";
import type { Level } from "./logic.js";
import { pointNet, referenceSupply, voltageAt } from "./measure.js";
import { expandNetworks } from "./network.js";
import { isDisplay, packagePins } from "./packages.js";

export interface ProbeReading {
  point: string;
  reference: string | null;
  volts: number | null;
  level: Level | null;
  drive: Level | null;
  basis: "logic" | "ttl" | "floating" | "unavailable";
}

/** A logic probe uses circuit ground, independent of the meter's black lead. */
export function probe(
  circuit: Circuit, report: Report, point: string, points: Readonly<Record<string, string>> = {},
): ProbeReading {
  circuit = expandNetworks(circuit);
  const source = referenceSupply(circuit, report);
  const reference = source ? source.id + ".b" : null;
  const name = pointNet(circuit, report, point, points);
  const volts = voltageAt(report, name);
  const empty: ProbeReading = { point, reference, volts, level: null, drive: null, basis: "unavailable" };
  if (name === undefined) return empty;

  // The digital solver joins closed switches. Read the resolved level on
  // that whole net, but only describe drive when probing a specific pin.
  if (report.logic) {
    const { pins, drives } = report.logic;
    const { net, root } = wiring(circuit);
    const target = root(name);
    for (const part of circuit.parts) {
      if (part.kind !== "ic") continue;
      for (const contact of packagePins(part)) {
        // Display traces track the driver across a resistor, not the
        // voltage on the physical contact touched by the probe.
        if (isDisplay(part.chip) && contact.role === "segment") continue;
        const pin = part.id + "." + contact.number;
        if (!Object.hasOwn(pins, pin) || net(pin) !== target) continue;
        const drive = drives && Object.hasOwn(drives, point) ? drives[point]! : null;
        return { ...empty, level: pins[pin]!, drive, basis: "logic" };
      }
    }
  }
  if (volts !== null) return { ...empty, level: ttl(volts), basis: "ttl" };
  // Both DC solvers omit isolated analog nets. Only the standalone DC
  // solver also emits a Floating diagnostic for each one.
  if (report.measurements && !Object.hasOwn(report.measurements.volts, name)) {
    return { ...empty, level: "Z", basis: "floating" };
  }
  return empty;
}
