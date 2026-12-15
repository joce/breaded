import { Schema } from "effect";
import type { Circuit } from "./circuit.js";
import type { LogicFrame, logicTrace } from "./digital.js";
import type { Level } from "./logic.js";
import { packagePins, type IC } from "./packages.js";

export const Edge = Schema.Literals(["rising", "falling", "change"]);
export type Edge = typeof Edge.Type;
export type Word = { label: string; pins: string[] };
export type Signal = { pin: string; name: string };

// Keep bit order explicit. On a DIP it often runs backwards or crosses
// the center gap. The first displayed bit is always the most significant.
export function words({ id, chip }: IC): Word[] {
  const group = (name: string, numbers: number[]): Word =>
    ({ label: id + "." + name, pins: numbers.map(n => id + "." + n) });
  if (typeof chip !== "string" && chip.model.kind === "machine" && chip.model.initial.length <= 8) {
    const pins = chip.pins.filter(p => p.role === "output").sort((a, b) => a.number - b.number);
    return [group("State", pins.map(p => p.number))];
  }
  switch (chip) {
    case "RAM16": case "EEPROM256": return [
      group("Data", [13, 14, 15, 16, 17, 18, 19, 20]),
      group("Address", chip === "RAM16" ? [4, 3, 2, 1] : [8, 7, 6, 5, 4, 3, 2, 1]),
    ];
    case "74LS173A": return [group("Q", [6, 5, 4, 3]), group("D", [11, 12, 13, 14])];
    case "74LS245": return [group("A", [9, 8, 7, 6, 5, 4, 3, 2]), group("B", [11, 12, 13, 14, 15, 16, 17, 18])];
    case "74LS283": return [group("Sum", [10, 13, 1, 4]), group("A", [12, 14, 3, 5]), group("B", [11, 15, 2, 6])];
    case "BCD10": return [group("Q", [6, 7, 8, 9])];
    case "COUNT24": case "COUNT60": return [group("T", [13, 12, 11, 10]), group("Q", [9, 8, 6, 5])];
    default: return [];
  }
}

export function signals(circuit: Circuit): Signal[] {
  return circuit.parts.flatMap(part => part.kind === "ic" &&
    (typeof part.chip === "string" || part.chip.model.kind !== "network") ? packagePins(part)
    .filter(p => p.role === "input" || p.role === "io" || p.role === "output" || p.role === "segment")
    .map(p => ({ pin: part.id + "." + p.number, name: p.name })) : []);
}

export function readWord(word: Word, frame: LogicFrame) {
  const bits = (levels: Record<string, Level>) => word.pins.map(pin => levels[pin] ?? "Z").join("");
  const binary = bits(frame.pins);
  const hex = /^[01]+$/.test(binary)
    ? "0x" + parseInt(binary, 2).toString(16).toUpperCase().padStart(Math.ceil(binary.length / 4), "0")
    : null;
  const drives = frame.drives;
  return drives && word.pins.every(pin => Object.hasOwn(drives, pin))
    ? { binary, hex, drive: bits(drives) } : { binary, hex };
}

export function transition(a: Level, b: Level) {
  return a === b ? null : a === "0" && b === "1" ? "rising" : a === "1" && b === "0" ? "falling" : "change";
}

export function matches(frames: readonly LogicFrame[], pin: string, edge: Edge) {
  const hits: LogicFrame[] = [];
  for (let i = 1; i < frames.length; ++i) {
    const frame = frames[i]!;
    const change = transition(frames[i - 1]!.pins[pin]!, frame.pins[pin]!);
    if (change && (edge === "change" || change === edge)) hits.push(frame);
  }
  return hits;
}

export function capture(circuit: Circuit, trace: ReturnType<typeof logicTrace>, pin: string, edge: Edge) {
  const labels = signals(circuit);
  if (!labels.some(p => p.pin === pin)) throw new Error("Choose a logic signal to trigger on. Unknown pin " + pin + ".");
  const groups = circuit.parts.flatMap(p => p.kind === "ic" ? words(p) : []);
  const times = matches(trace.frames, pin, edge).map(f => f.time);
  return {
    ...trace, signals: labels, groups, trigger: { pin, edge, times },
    frames: trace.frames.map(frame => ({
      ...frame, words: Object.fromEntries(groups.map(word => [word.label, readWord(word, frame)])),
    })),
  };
}
