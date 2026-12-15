import type { Device } from "./circuit.js";

export type IC = Extract<Device, { kind: "ic" }>;
export interface PackagePin {
  readonly number: number;
  readonly name: string;
  readonly role: "input" | "output" | "power" | "ground" | "nc" | "analog";
}

// TI SDLS025D §5, N package, top view. Numbering runs counterclockwise.
const ls00: readonly PackagePin[] = [
  "1A", "1B", "1Y", "2A", "2B", "2Y", "GND", "3Y", "3B", "3A", "4Y", "4B", "4A", "VCC",
].map((name, index) => ({
  name, number: index + 1,
  role: name === "GND" ? "ground" : name === "VCC" ? "power" : name.endsWith("Y") ? "output" : "input",
}));

// TI SLFS022K table 4-1, P package. The timing network has analog levels.
const ne555: readonly PackagePin[] = [
  { number: 1, name: "GND", role: "ground" },
  { number: 2, name: "TRIG", role: "analog" },
  { number: 3, name: "OUT", role: "output" },
  { number: 4, name: "RESET", role: "input" },
  { number: 5, name: "CONT", role: "analog" },
  { number: 6, name: "THRES", role: "analog" },
  { number: 7, name: "DISCH", role: "analog" },
  { number: 8, name: "VCC", role: "power" },
];

export const ls00Gates = [[1, 2, 3], [4, 5, 6], [10, 9, 8], [13, 12, 11]] as const;
export const partNumber = ({ chip }: IC) => typeof chip === "string" ? chip : chip.id;

/** Sparse definitions leave unused physical contacts in the package. */
export function packagePins({ chip }: IC): readonly PackagePin[] {
  if (chip === "74LS00") return ls00;
  if (chip === "NE555") return ne555;
  const pins = new Map(chip.pins.map(p => [p.number, p]));
  const size = Math.max(4, 2 * Math.ceil(Math.max(...pins.keys()) / 2));
  if (size > 60) throw new Error("Pin number exceeds the board's 60-pin limit.");
  return Array.from({ length: size }, (_, i) => pins.get(i + 1) ?? { name: "NC", number: i + 1, role: "nc" });
}

export function pinOffset(part: IC, number: number, turn = 0) {
  const total = packagePins(part).length;
  const left = number <= total / 2;
  let x = left ? -100 : 100;
  let y = ((left ? number - 1 : total - number) - (total / 2 - 1) / 2) * 40;
  for (let i = 0; i < turn; i++) [x, y] = [-y, x];
  return { x, y };
}
