import type { Device } from "./circuit.js";

export type IC = Extract<Device, { kind: "ic" }>;
export interface PackagePin {
  readonly number: number;
  readonly name: string;
  readonly role: "input" | "output" | "power" | "ground";
}

// TI SDLS025D §5, N package, top view. Numbering runs counterclockwise.
const ls00: readonly PackagePin[] = [
  "1A", "1B", "1Y", "2A", "2B", "2Y", "GND", "3Y", "3B", "3A", "4Y", "4B", "4A", "VCC",
].map((name, index) => ({
  name, number: index + 1,
  role: name === "GND" ? "ground" : name === "VCC" ? "power" : name.endsWith("Y") ? "output" : "input",
}));

export function packagePins(part: IC): readonly PackagePin[] {
  switch (part.chip) {
    case "74LS00": return ls00;
  }
}

export function pinOffset(part: IC, number: number, turn = 0) {
  const total = packagePins(part).length;
  const left = number <= total / 2;
  let x = left ? -100 : 100;
  let y = ((left ? number - 1 : total - number) - (total / 2 - 1) / 2) * 40;
  for (let i = 0; i < turn; i++) [x, y] = [-y, x];
  return { x, y };
}
