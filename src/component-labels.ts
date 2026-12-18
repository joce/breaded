import type { Device } from "./circuit.js";

// A saved pulse starts at volts. The historical "low" field is its second level.
export function pulseSummary({ volts, pulse }: Extract<Device, { kind: "source" }>) {
  if (!pulse || volts === pulse.low) return "Constant at " + volts + " V";
  const phase = (level: string, value: number, fraction: number) =>
    level + " " + value + " V for " + Number((fraction * 100).toPrecision(12)) + "%";
  const high = volts > pulse.low;
  return phase(high ? "High" : "Low", volts, pulse.duty) + " · " +
    phase(high ? "Low" : "High", pulse.low, 1 - pulse.duty);
}
