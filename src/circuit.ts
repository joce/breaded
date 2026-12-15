import { Data, Effect, Schema } from "effect";
import { IdealLoop, solve, type Part, type Reading } from "./dc.js";
import { LedConflict } from "./led-network.js";
import { Id } from "./identity.js";
import { FloatingTerminal } from "./nonlinear.js";
import { packagePins } from "./packages.js";
import { isMemory, memoryImage } from "./memory.js";
import { inspectLogic, type LogicFrame } from "./digital.js";
import { Chip } from "./library.js";
import { checkPlaceable } from "./combinational.js";
import { expandNetworks } from "./network.js";

// Pin names never change when a symbol moves or a package turns around.
const Pin = Schema.String.check(Schema.isPattern(/^[A-Za-z][A-Za-z0-9_-]{0,63}\.(a|b|base|[1-9]\d*)$/));
const Net = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9_+.\-]{0,95}$/));
const Positive = Schema.Finite.check(Schema.isGreaterThan(0));
const Pulse = Schema.Struct({
  low: Schema.Finite, period: Positive, duty: Positive.check(Schema.isLessThan(1)),
});
const Generator = Schema.Struct({
  wave: Schema.Literals(["sine", "triangle", "square"]),
  hz: Schema.Finite.check(Schema.isBetween({ minimum: 0.1, maximum: 1e6 })),
  amplitude: Positive,
});

const junction = { id: Id, saturation: Positive, limit: Positive, damaged: Schema.optionalKey(Schema.Boolean) };
// Freeze the behavior with the placed part. A later library import must
// never silently change a saved circuit, a replay or a schematic copy.
export const Definition = Chip.check(Schema.makeFilter(chip => {
  try { checkPlaceable(chip); }
  catch (error) { return error instanceof Error ? error.message : "Invalid IC."; }
  return undefined;
}));
export const BuiltIn = Schema.Literals([
  "74LS00", "74LS173A", "74LS245", "74LS283", "NE555", "BCD10", "COUNT60", "COUNT24",
  "BCD-CC", "BCD-CA", "HEX-CC", "SEG7-CC", "SEG7-CA", "RAM16", "EEPROM256",
  "SEG9-CC", "SEG9-CA", "SEG14-CC", "SEG14-CA", "SEG16-CC", "SEG16-CA",
]);
export const ChipChoice = Schema.Union([BuiltIn, Definition]);
export const Device = Schema.Union([
  Schema.Struct({ id: Id, kind: Schema.Literal("ic"), chip: ChipChoice,
    image: Schema.optionalKey(Schema.String),
    preset: Schema.optionalKey(Schema.Int), carry: Schema.optionalKey(Schema.Boolean) })
    .check(Schema.makeFilter(({ chip, image, preset, carry }) => {
      if (image !== undefined) {
        if (!isMemory(chip)) return "Only memory chips accept a byte image.";
        try { memoryImage(chip, image); }
        catch (error) { return error instanceof Error ? error.message : "Invalid memory image."; }
      }
      if (preset === undefined && carry === undefined) return;
      if (chip !== "COUNT60" && chip !== "COUNT24") return "Only paired counters accept a preset.";
      if (carry && preset !== 0) return "A high carry requires a zero preset.";
      const maximum = chip === "COUNT60" ? 59 : 23;
      if (preset !== undefined && (preset < 0 || preset > maximum)) return "Preset must be between 0 and " + maximum + ".";
    })),
  Schema.Struct({ ...junction, kind: Schema.Literal("diode"), ideality: Positive }),
  Schema.Struct({ ...junction, kind: Schema.Literal("npn"), beta: Positive, reverseBeta: Positive }),
  Schema.Struct({ id: Id, kind: Schema.Literal("source"), volts: Schema.Finite, pulse: Schema.optionalKey(Pulse),
    generator: Schema.optionalKey(Generator) }).check(Schema.makeFilter(({ pulse, generator, volts }) => {
      if (pulse && generator) return "Choose a pulse or a function generator.";
      if (generator && Math.abs(volts) + generator.amplitude > 1000) return "Keep the waveform within ±1000 V.";
    })),
  Schema.Struct({ id: Id, kind: Schema.Literal("inductor"),
    henries: Schema.Finite.check(Schema.isBetween({ minimum: 1e-9, maximum: 100 })) }),
  Schema.Struct({ id: Id, kind: Schema.Literal("capacitor"), farads: Positive, initial: Schema.Finite }),
  Schema.Struct({ id: Id, kind: Schema.Literal("resistor"), ohms: Positive,
    deviation: Schema.optionalKey(Schema.Finite.check(Schema.isBetween({ minimum: -0.5, maximum: 0.5 }))) }),
  Schema.Struct({ id: Id, kind: Schema.Literal("switch"), closed: Schema.Boolean }),
  Schema.Struct({ id: Id, kind: Schema.Literal("led"), drop: Positive }),
]);
export type Device = typeof Device.Type;

export function canConfigure(part: Device, next: Device) {
  return part.id === next.id && part.kind === next.kind &&
    (part.kind !== "ic" || (next.kind === "ic" && isMemory(part.chip) && part.chip === next.chip));
}

export type Side = "a" | "b" | "base" | `${number}`;
export function sides(part: Device): readonly Side[] {
  if (part.kind === "ic") return packagePins(part).map(p => `${p.number}` as const);
  return part.kind === "npn" ? ["a", "base", "b"] : ["a", "b"];
}
export const pinsOf = (part: Device) => sides(part).map(side => part.id + "." + side);
export const resistance = (part: Device & { kind: "resistor" }) => part.ohms * (1 + (part.deviation ?? 0));

export const Edit = Schema.TaggedUnion({
  Place: { part: Device },
  Configure: { part: Device },
  Wire: { pin: Pin, net: Net },
  Disconnect: { pin: Pin },
  Remove: { id: Id },
  Select: { id: Schema.NullOr(Id) },
});
export type Edit = typeof Edit.Type;
export interface Circuit {
  readonly parts: readonly Device[];
  readonly connections: Readonly<Record<string, string>>;
  readonly selection: string | null;
}

export const emptyCircuit = (): Circuit => ({ parts: [], connections: {}, selection: null });

export class EditError extends Data.TaggedError("EditError")<{ message: string }> {}
const decode = Schema.decodeUnknownSync(Schema.Array(Edit));

/** A failing command discards the entire draft, including any selection change. */
export function edit(circuit: Circuit, input: unknown) {
  return Effect.try({
    try: () => {
      const commands = decode(input, { onExcessProperty: "error" });
      return applyCommands(circuit, commands);
    },
    catch: cause => new EditError({ message: cause instanceof Error ? cause.message : String(cause) }),
  });
}

function applyCommands(circuit: Circuit, commands: readonly Edit[]): Circuit {
  const parts = new Map(circuit.parts.map(p => [p.id, p]));
  const connections = { ...circuit.connections };
  let selection = circuit.selection;
  function requirePart(id: string) {
    const part = parts.get(id);
    if (!part) throw new Error("Unknown component " + id);
    return part;
  }
  for (const command of commands) {
    switch (command._tag) {
      case "Place":
        if (parts.has(command.part.id)) throw new Error("Duplicate component " + command.part.id);
        parts.set(command.part.id, { ...command.part });
        break;
      case "Configure":
        if (!canConfigure(requirePart(command.part.id), command.part)) {
          if (command.part.kind === "ic") throw new Error("Remove and place the chip to change its definition.");
          throw new Error("Cannot change component type for " + command.part.id);
        }
        parts.set(command.part.id, { ...command.part });
        break;
      case "Wire":
      case "Disconnect": {
        const { pin } = command;
        const part = requirePart(pin.slice(0, pin.indexOf(".")));
        if (!pinsOf(part).includes(pin)) throw new Error("Unknown pin " + pin);
        if (command._tag === "Wire") {
          if (Object.hasOwn(connections, pin)) throw new Error(pin + " is already connected.");
          connections[pin] = command.net;
        } else {
          if (!Object.hasOwn(connections, pin)) throw new Error(pin + " is already disconnected.");
          delete connections[pin];
        }
        break;
      }
      case "Remove":
        for (const pin of pinsOf(requirePart(command.id))) delete connections[pin];
        parts.delete(command.id);
        if (selection === command.id) selection = null;
        break;
      case "Select":
        if (command.id !== null) requirePart(command.id);
        selection = command.id;
        break;
    }
  }
  return { parts: [...parts.values()], connections, selection };
}

export type Diagnostic = {
  code: "MissingPin" | "MissingSupply" | "Unsupported" | "SolverError" | "Floating" | "Overcurrent"
    | "Contention" | "MissingPower" | "FloatingInput" | "Indeterminate" | "Unstable";
  message: string;
  pin?: string;
  net?: string;
  part?: string;
  ledConflict?: { ids: readonly string[]; reason: LedConflict["reason"] };
};

export interface Report {
  selection: string | null;
  logic?: LogicFrame;
  measurements: Reading | null;
  diagnostics: Diagnostic[];
}

export function netlist(circuit: Circuit): Part[] {
  const { parts, connections } = expandNetworks(circuit);
  return parts.map(part => {
    if (part.kind === "ic") throw new Error("Use the logic trace for " + part.id + ".");
    const a = connections[part.id + ".a"];
    const b = connections[part.id + ".b"];
    if (!a || !b) throw new Error("Unconnected pin on " + part.id);
    if (part.kind === "npn") {
      const base = connections[part.id + ".base"];
      if (!base) throw new Error("Unconnected base on " + part.id);
      return { ...part, a, b, base };
    }
    if (part.kind === "resistor") return { ...part, a, b, ohms: resistance(part) };
    return { ...part, a, b };
  });
}

/** Incomplete work is a valid document. Never reuse stale readings after a broken edit. */
export function inspect(circuit: Circuit): Report {
  circuit = expandNetworks(circuit);
  const { parts, connections, selection } = circuit;
  if (parts.some(p => p.kind === "ic")) return inspectLogic(circuit);
  const diagnostics: Diagnostic[] = [];
  let measurements: Reading | null = null;
  const supplies = parts.filter(p => p.kind === "source");
  const leds = parts.filter(p => p.kind === "led");
  if (!supplies.length) diagnostics.push({ code: "MissingSupply", message: "Add a DC supply." });
  // The current solver allocates a dense matrix. Bound it independently of the editor.
  const nonlinear = parts.some(p => p.kind === "npn" || p.kind === "diode");
  if (parts.length > 128 || (!nonlinear && supplies.length > 1)) {
    diagnostics.push({ code: "Unsupported", message: "Linear DC mode supports up to 128 parts and one supply." });
  } else if (nonlinear && leds.length > 1) {
    diagnostics.push({ code: "Unsupported", message: "Circuits with diodes or transistors support only one LED." });
  }
  for (const part of parts) {
    for (const pin of pinsOf(part)) {
      if (!connections[pin]) diagnostics.push({ code: "MissingPin", pin, part: part.id, message: "Connect " + pin + "." });
    }
  }
  if (diagnostics.length === 0) {
    try {
      measurements = solve(netlist(circuit), issue => diagnostics.push(issue));
    } catch (error) {
      diagnostics.push({
        code: "SolverError", message: error instanceof Error ? error.message : String(error),
        ...(error instanceof IdealLoop ? { part: error.part } : {}),
        ...(error instanceof LedConflict ? { part: error.ids[0]!, ledConflict: { ids: error.ids, reason: error.reason } } : {}),
        ...(error instanceof FloatingTerminal ? { part: error.part, net: error.net } : {}),
      });
    }
  }
  return { selection, measurements, diagnostics };
}
