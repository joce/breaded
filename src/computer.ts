import type { Circuit } from "./circuit.js";
import { logicTrace, type LogicFrame } from "./digital.js";
import { hexDigit } from "./segments.js";

export const maxSteps = 16;
const registers = ["PC", "AL", "AH", "BL", "BH", "OutL", "OutH"];
const probes = new Map<string, string>([
  ...registers.map(id => [id, "74LS173A"] as const),
  ["Program", "EEPROM256"], ["Control", "EEPROM256"], ["RAM", "RAM16"],
  ["UpperDigit", "SEG7-CC"], ["LowerDigit", "SEG7-CC"],
]);
export const isComputer = (circuit: Circuit) => circuit.parts.filter(p =>
  p.kind === "ic" && probes.get(p.id) === p.chip).length >= probes.size - 2;

function sample(frame: LogicFrame, step: number, time: number) {
  const { pins, memory, displays } = frame;
  // Probe the actual pins, including the illuminated segments. A
  // disconnected carry or a rewired control store must change the run.
  const bits = (id: string, positions: number[]) => positions.map(n => pins[id + "." + n] ?? "X").join("");
  const value = (word: string) => /^[01]+$/.test(word) ? parseInt(word, 2) : -1;
  const nibble = (id: string) => bits(id, [6, 5, 4, 3]);
  const register = (id: string) => value(nibble(id + "H") + nibble(id + "L"));
  const digit = (id: string) => hexDigit(displays?.[id]?.lit ?? "");
  const halted = registers.every(id => pins[id + ".9"] === "1")
    && pins["RAM.10"] === "0";
  return {
    step, time, pc: value(nibble("PC")), instruction: value(bits("Program", [13, 14, 15, 16, 17, 18, 19, 20])),
    a: register("A"), b: register("B"), out: register("Out"), ram: memory?.image ?? "",
    display: digit("UpperDigit") + digit("LowerDigit"), halted,
  };
}

// A cursor into a single pin-level simulation. No instruction emulation.
// Sample after both cascaded adders and the display have settled.
export function computerRun(circuit: Circuit, count: number) {
  if (!Number.isInteger(count) || count < 0 || count > maxSteps) throw new Error("Choose 0 to 16 instructions.");
  for (const [id, chip] of probes) {
    if (!circuit.parts.some(p => p.kind === "ic" && p.id === id && p.chip === chip)) {
      throw new Error("Missing computer probe " + id + " (" + chip + "). Undo the removal or reopen the 8-bit computer example.");
    }
  }
  const clock = circuit.parts.find(p => p.id === "Clock");
  if (clock?.kind !== "source" || !clock.pulse || Math.round(clock.pulse.period * 1e9) !== 1000 ||
      Math.round(clock.pulse.duty * clock.pulse.period * 1e9) !== 500 || clock.volts !== 5 || clock.pulse.low !== 0) {
    throw new Error("Use the computer’s Clock source with a 0–5 V pulse, 0.001 ms period and 50% duty.");
  }
  const { frames, diagnostics } = logicTrace(circuit, count * 1000 + 200, undefined, "RAM");
  const samples: LogicFrame[] = [];
  const steps: ReturnType<typeof sample>[] = [];
  let index = 0;
  for (let i = 0; i <= count; ++i) {
    const time = i * 1000 + 200;
    while (index + 1 < frames.length && frames[index + 1]!.time <= time) index++;
    const frame = frames[index]!;
    const reading = sample(frame, i, time);
    samples.push(frame);
    steps.push(reading);
    if (reading.halted) break;
  }
  return { steps, samples, diagnostics };
}

export function computerTrace(circuit: Circuit, count: number) {
  const { steps, diagnostics } = computerRun(circuit, count);
  return { steps, diagnostics };
}
