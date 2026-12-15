import type { Device } from "./circuit.js";
import { isMemory } from "./memory.js";

export type IC = Extract<Device, { kind: "ic" }>;
export interface PackagePin {
  readonly number: number;
  readonly name: string;
  readonly role: "input" | "output" | "io" | "power" | "ground" | "nc" | "analog" | "segment" | "common";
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

// DIP pin numbers from TI SDLS067A, SDLS146B and SDLS095A.
function dataPins(names: string[], outputs: number[], io: number[] = []): PackagePin[] {
  return names.map((name, i) => ({
    number: i + 1, name, role: name === "GND" ? "ground" : name === "VCC" ? "power" :
      io.includes(i + 1) ? "io" : outputs.includes(i + 1) ? "output" : "input",
  }));
}
const dataParts = {
  "74LS173A": dataPins(["M", "N", "1Q", "2Q", "3Q", "4Q", "CLK", "GND",
    "G1", "G2", "4D", "3D", "2D", "1D", "CLR", "VCC"], [3, 4, 5, 6]),
  "74LS245": dataPins(["DIR", "A1", "A2", "A3", "A4", "A5", "A6", "A7", "A8", "GND",
    "B8", "B7", "B6", "B5", "B4", "B3", "B2", "B1", "/OE", "VCC"], [], [2,3,4,5,6,7,8,9,11,12,13,14,15,16,17,18]),
  "74LS283": dataPins(["S2", "B2", "A2", "S1", "A1", "B1", "C0", "GND",
    "C4", "S4", "B4", "A4", "S3", "A3", "B3", "VCC"], [1, 4, 9, 10, 13]),
};
export const isDataPart = (chip: IC["chip"]): chip is keyof typeof dataParts =>
  typeof chip === "string" && Object.hasOwn(dataParts, chip);

// Breaded teaching packages. Decoder and counter count bits from the LSB.
function logicPins(names: string[], inputs: number): PackagePin[] {
  return names.map((name, i) => ({
    name, number: i + 1, role: name === "GND" ? "ground" : name === "VCC" ? "power" :
      name === "NC" ? "nc" : i < inputs ? "input" : "output",
  }));
}
const decade = logicPins(["CLK", "RESET", "EN", "CARRY", "GND", "Q3", "Q2", "Q1", "Q0", "VCC"], 3);
function memoryPins(upper: string[]): PackagePin[] {
  return logicPins(["A0", "A1", "A2", "A3", ...upper, "/CS", "/OE", "/WE", "GND",
    "D7", "D6", "D5", "D4", "D3", "D2", "D1", "D0", "WP", "NC", "NC", "VCC"], 21)
    .map(pin => pin.name.startsWith("D") ? { ...pin, role: "io" } : pin);
}
const memory = {
  RAM16: memoryPins(["NC", "NC", "NC", "NC"]),
  EEPROM256: memoryPins(["A4", "A5", "A6", "A7"]),
};
const pair = logicPins(["CLK", "RESET", "EN", "CARRY", "Q0", "Q1", "GND", "Q2", "Q3", "T0", "T1", "T2", "T3", "VCC"], 3);
export const isPair = (chip: IC["chip"]) => chip === "COUNT60" || chip === "COUNT24";
const decoder = logicPins(["D0", "D1", "D2", "D3", "NC", "NC", "NC", "GND", "g", "f", "e", "d", "c", "b", "a", "VCC"], 4);

// Kingbright SC56-11EWA / SA56-11EWA numbering on a compact carrier.
const seven: PackagePin[] = ["e", "d", "COM", "c", "DP", "b", "a", "COM", "f", "g"].map((name, i) => ({
  number: i + 1, name, role: name === "COM" ? "common" : "segment",
}));
// Breaded carriers extend the ten contacts of the seven-segment part.
// Each new stroke has an independent drive. Reserve p for the point.
function extended(letters: string): PackagePin[] {
  const pins = [...seven];
  for (const name of letters) pins.push({ number: pins.length + 1, name, role: "segment" });
  if (pins.length % 2) pins.push({ number: pins.length + 1, name: "NC", role: "nc" });
  return pins;
}
const displays = { 7: seven, 9: extended("hi"), 14: extended("hijklmn"), 16: extended("hijklmnoq") };
export type DisplaySize = keyof typeof displays;
const sizes = { "SEG7-CC": 7, "SEG7-CA": 7, "SEG9-CC": 9, "SEG9-CA": 9,
  "SEG14-CC": 14, "SEG14-CA": 14, "SEG16-CC": 16, "SEG16-CA": 16 } as const;
export const isDisplay = (chip: IC["chip"]): chip is keyof typeof sizes =>
  typeof chip === "string" && Object.hasOwn(sizes, chip);
export const displaySize = (chip: keyof typeof sizes) => sizes[chip];
export const commonAnode = (chip: IC["chip"]) => isDisplay(chip) && chip.endsWith("-CA");
export const isDecoder = (chip: IC["chip"]) => chip === "BCD-CC" || chip === "BCD-CA" || chip === "HEX-CC";

/** Sparse definitions leave unused physical contacts in the package. */
export function packagePins({ chip }: IC): readonly PackagePin[] {
  if (chip === "74LS00") return ls00;
  if (isDataPart(chip)) return dataParts[chip];
  if (isMemory(chip)) return memory[chip];
  if (chip === "NE555") return ne555;
  if (chip === "BCD10") return decade;
  if (isPair(chip)) return pair;
  if (isDecoder(chip)) return decoder;
  if (isDisplay(chip)) return displays[displaySize(chip)];
  const pins = new Map(chip.pins.map(p => [p.number, p]));
  const size = Math.max(4, 2 * Math.ceil(Math.max(...pins.keys()) / 2));
  if (size > 60) throw new Error("Pin number exceeds the board's 60-pin limit.");
  return Array.from({ length: size }, (_, i) => pins.get(i + 1) ?? { name: "NC", number: i + 1, role: "nc" });
}

// Group the bars on the schematic in decoder order. The physical
// package keeps its original numbering around the two rows.
const displayLeft = [5, 7, 6, 4, 2, 1, 9, 10];
export const symbolExtent = (part: IC) => isDisplay(part.chip) && displaySize(part.chip) === 7
  ? 160 : packagePins(part).length * 10;
export function pinOffset(part: IC, number: number, turn = 0) {
  const total = packagePins(part).length;
  const left = number <= total / 2;
  let x = left ? -100 : 100;
  let y = ((left ? number - 1 : total - number) - (total / 2 - 1) / 2) * 40;
  if (isDisplay(part.chip) && displaySize(part.chip) === 7) {
    const row = displayLeft.indexOf(number);
    x = row < 0 ? 100 : -100;
    y = row < 0 ? (number === 8 ? -20 : 20) : row * 40 - 140;
  }
  for (let i = 0; i < turn; i++) [x, y] = [-y, x];
  return { x, y };
}
