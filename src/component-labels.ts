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

const colors = ["#272221", "#894329", "#d02221", "#f17b15", "#ffdb20",
  "#1c874d", "#2365ba", "#813ba4", "#7c8380", "#f5f2ef"];
const gold = "#bf9434";

// Freeform values may have more precision than a four-band resistor can show.
// Use the shortest decimal representation to avoid rounding e.g. 4.7 Ω down.
export function stripes(ohms: number) {
  const [coefficient, exponent] = ohms.toExponential().split("e");
  const digits = coefficient!.replace(".", "").padEnd(2, "0");
  const power = Number(exponent) - 1;
  if (digits.length > 2 || power < -2 || power > 9) return [];
  const multiplier = power === -2 ? "#b7babe" : power === -1 ? gold : colors[power]!;
  return [colors[Number(digits[0])]!, colors[Number(digits[1])]!, multiplier, gold];
}

export function resistorMarking({ ohms, deviation = 0 }: Extract<Device, { kind: "resistor" }>) {
  const percent = Number((deviation * 100).toPrecision(14));
  const sign = deviation > 0 ? "+" : deviation < 0 ? "−" : "";
  const marked = stripes(ohms).length > 0;
  const limit = (factor: number) => Number((ohms * factor).toPrecision(8));
  return {
    summary: "Deviation · " + sign + Math.abs(percent) + "%",
    range: marked ? "Gold band · ±5% tolerance (" + limit(0.95) + "–" + limit(1.05) + " Ω)"
      : "This nominal value has no four-band marking.",
    outside: marked && Math.abs(deviation) > 0.05,
  };
}
