import type { Circuit, Device, Diagnostic, Report } from "./circuit.js";
import { prepare, type Part, type Reading } from "./dc.js";
import { nand, simulateLogic, type Drive, type Gate, type Level, type MemorySnapshot } from "./logic.js";
import { isDataPart, isDecoder, isDisplay, isPair, ls00Gates, packagePins, type IC } from "./packages.js";
import { dataGates } from "./ls-data.js";
import { isMemory, memoryGates } from "./memory.js";
import { pairGates } from "./pair.js";
import { counterGates } from "./counter.js";
import { connectDisplays, decoderGates, decoderLimit, illuminated, segmentDrop } from "./segments.js";
import { compileChip } from "./combinational.js";
import { expandNetworks } from "./network.js";
import { machineGates } from "./machine.js";
import { findLocal, localGates } from "./trusted.js";
import { oscillator, type Capacitor, type Oscillator } from "./astable.js";
import { timerEdges, type Manual } from "./timer.js";

export type LogicFrame = {
  time: number;
  pins: Record<string, Level>;
  /** A tri-state pin can read a value on the bus while driving Z itself. */
  drives?: Record<string, Level>;
  memory?: MemorySnapshot;
  displays?: Record<string, ReturnType<typeof illuminated>>;
};
type Supply = Extract<Device, { kind: "source" }> & { a: string; b: string };
// Roundoff in a divider at exactly 0.8 V or 2 V can move the last bit.
const margin = 32 * Number.EPSILON;
export const ttl = (v: number): Level => v <= 0.8 + margin ? "0" : v >= 2 - margin ? "1" : "X";

function gatesFor(part: IC, net: (pin: string) => string): Gate[] {
  const pin = (n: number) => part.id + "." + n;
  if (part.chip === "NE555" || isDisplay(part.chip)) return [];
  if (isDataPart(part.chip)) return dataGates(part.id, part.chip, net);
  if (isMemory(part.chip)) return memoryGates(part.id, part.chip, net, part.image);
  if (part.chip === "BCD10") return counterGates(part.id, net);
  if (isPair(part.chip)) return pairGates(part.id, net, part.chip === "COUNT60" ? 60 : 24, part.preset ?? 0, part.carry);
  if (isDecoder(part.chip)) return decoderGates(part.id, net, part.chip === "BCD-CA", part.chip === "HEX-CC");
  if (part.chip !== "74LS00") {
    const { pins, model } = part.chip;
    if (model.kind === "machine") return machineGates(part.id, pins, model, net);
    if (model.kind === "local") return localGates(part.id, findLocal(pins, model), net);
    const behavior = compileChip(part.chip);
    const inputs = behavior.inputs.map(n => net(pin(n)));
    // A combinational package is one timed stage for either representation.
    return behavior.outputs.map((n, index) => ({
      pin: pin(n), net: net(pin(n)), inputs, rise: 10, fall: 10,
      evaluate: values => behavior.evaluate(values)[index]!,
    }));
  }
  // TI SDLS025D §6.9. Delays apply to the output edge.
  return ls00Gates.map(([a, b, y]) => ({
    pin: pin(y), net: net(pin(y)), inputs: [net(pin(a)), net(pin(b))], evaluate: nand, rise: 9, fall: 10,
  }));
}

// A closed switch is a wire for logic, including for driver conflicts.
// Keep the original strip names on the outside for meters and probes.
export function wiring({ parts, connections }: Circuit) {
  const parent = new Map<string, string>();
  function root(name: string) {
    while (parent.has(name)) name = parent.get(name)!;
    return name;
  }
  const net = (pin: string) => root(connections[pin] ?? "@" + pin);
  const links: Part[] = [];
  for (const part of parts) {
    const display = part.kind === "ic" && isDisplay(part.chip);
    if (!display && (part.kind !== "switch" || !part.closed)) continue;
    const left = part.id + (display ? ".3" : ".a"), right = part.id + (display ? ".8" : ".b");
    const a = net(left), b = net(right);
    if (a === b) continue;
    if (display) links.push({ kind: "switch", closed: true, id: part.id + ".COM",
      a: connections[left] ?? "@" + left, b: connections[right] ?? "@" + right });
    parent.set(a < b ? b : a, a < b ? a : b);
  }
  return { net, root, links };
}

function compile(circuit: Circuit) {
  const { parts, connections } = circuit;
  if (parts.length > 128) throw new Error("Use up to 128 components in a logic circuit.");
  const { net, links } = wiring(circuit);
  const diagnostics: Diagnostic[] = [];
  const chips = parts.filter(p => p.kind === "ic");
  const supplies: Supply[] = [], resistors: Part[] = [];
  const capacitors: Capacitor[] = [];
  let led: (Part & { kind: "led" }) | undefined;
  for (const part of parts) {
    if (part.kind === "ic") continue;
    const pins = [part.id + ".a", part.id + ".b"];
    for (const pin of pins) if (!connections[pin]) {
      diagnostics.push({ code: "MissingPin", part: part.id, pin, message: "Connect " + pin + "." });
    }
    if (pins.some(p => !connections[p])) continue;
    const a = net(part.id + ".a"), b = net(part.id + ".b");
    switch (part.kind) {
      case "switch": break;
      case "source":
        if (part.generator) throw new Error("Use DC or a pulse train for logic signals on " + part.id + ".");
        supplies.push({ ...part, a, b }); break;
      case "capacitor": capacitors.push({ ...part, a, b }); break;
      case "resistor": resistors.push({ ...part, a, b, ohms: part.ohms * (1 + (part.deviation ?? 0)) }); break;
      case "led":
        if (led) throw new Error("Use a single indicator LED in a logic circuit.");
        led = { ...part, a, b };
        break;
      default: throw new Error("Logic supports supplies, switches, resistors and one indicator LED. Remove " + part.id + ".");
    }
  }
  const ground = supplies[0]?.b;
  if (supplies.some(s => s.b !== ground)) throw new Error("Connect every supply’s negative terminal to the same ground.");
  const gates: Gate[] = [];
  const clocks: Oscillator[] = [];
  const unpowered = new Set<string>();
  const terminals = chips.flatMap(chip => {
    return packagePins(chip).map(p => ({ ...p, pin: chip.id + "." + p.number, part: chip.id, chip: chip.chip }));
  });
  const components = [...supplies, ...resistors, ...capacitors, ...(led ? [led] : [])];
  const displays = connectDisplays(chips, net, components, ground, diagnostics);
  const decoderRails = new Map<string, number>();
  for (const chip of chips) {
    const labels = terminals.filter(p => p.part === chip.id);
    const positive = labels.find(p => p.role === "power");
    const negative = labels.find(p => p.role === "ground");
    if (!positive && !negative) {
      gates.push(...gatesFor(chip, net));
      continue;
    }
    if (!positive || !negative) throw new Error(chip.id + " needs power and ground together.");
    const power = positive.pin, gnd = negative.pin;
    const vcc = net(power);
    const sources = supplies.filter(s => s.a === vcc);
    const supply = sources[0];
    if (vcc !== ground && net(gnd) === ground && sources.length === 1 && supply && !supply.pulse &&
        supply.volts >= 4.75 && supply.volts <= 5.25) {
      if (chip.chip === "NE555") {
        clocks.push(oscillator(chip.id, supply.volts, net, components, terminals));
      } else {
        if (isDecoder(chip.chip)) decoderRails.set(chip.id, supply.volts);
        gates.push(...gatesFor(chip, net));
      }
    } else {
      if (chip.chip === "NE555") unpowered.add(chip.id);
      diagnostics.push({ code: "MissingPower", part: chip.id, pin: net(gnd) === ground ? power : gnd,
        message: "Connect " + power + " (" + positive.name + ") directly to a steady 4.75–5.25 V supply and " +
          gnd + " (" + negative.name + ") to its negative terminal." });
    }
  }
  const missingTimer = unpowered.size > 0;
  for (const c of capacitors) {
    if (clocks.some(o => c === o.capacitor || c === o.bypass)) continue;
    // Removing a rail jumper can isolate the chip, C and its ground
    // together. Preserve MissingPower for that circuit without hiding
    // capacitive loads on other digital pins.
    const touches = (pin: string) => net(pin) === c.a || net(pin) === c.b;
    if (terminals.some(p => unpowered.has(p.part) && [2, 5, 6].includes(p.number) && touches(p.pin))
        && !terminals.some(p => (p.role === "output" || p.role === "io") && touches(p.pin))) continue;
    throw new Error("Use " + c.id + " only as a 555 timing or control capacitor in a logic circuit.");
  }
  const outputs = [...gates, ...clocks];
  // Two ideal sources in parallel cannot tell us individual currents.
  // Keep each driver for the logic resolver, even across a short.
  const direct = new Set([ground, ...supplies.map(s => s.a)]);
  const parallel = direct.size <= supplies.length;
  if (parallel) diagnostics.push({ code: "SolverError", message: "Separate shorted or parallel voltage sources to measure current." });
  for (const gate of outputs) if (direct.has(gate.net) && !("triState" in gate && gate.triState)) {
    diagnostics.push({ code: "SolverError", pin: gate.pin, net: gate.net,
      message: gate.pin + " is wired directly to a supply rail. Disconnect the output from the rail." });
  }
  return { net, links, terminals, supplies, ground, gates, clocks, outputs, missingTimer,
    direct, parallel, resistors, led, diagnostics, displays, decoderRails };
}
type Network = ReturnType<typeof compile>;

function listening(p: Network["terminals"][number], pins: LogicFrame["pins"], previous?: LogicFrame["pins"]) {
  // A disabled register can share an idle bus without sampling its data.
  if (p.chip === "74LS173A" && p.number >= 11 && p.number <= 14 &&
      [9, 10, 15].some(n => pins[p.part + "." + n] === "1")) return false;
  if (p.role !== "io") return p.role === "input";
  if (isMemory(p.chip)) return pins[p.part + ".9"] === "0" && pins[p.part + ".10"] === "1" &&
    pins[p.part + ".21"] === "0" && (pins[p.part + ".11"] === "0" ||
      (pins[p.part + ".11"] === "1" && previous?.[p.part + ".11"] === "0"));
  // Only the receiving side of an enabled 74LS245 needs a defined level.
  return pins[p.part + ".19"] === "0" && pins[p.part + ".1"] === (p.number < 10 ? "1" : "0");
}

// The passive input solve cannot predict a signal delivered through a
// load by another gate. A released transceiver does not make a net stiff.
function checkLoads(n: Network, frames: LogicFrame[]) {
  const loads = n.led ? [...n.resistors, n.led] : n.resistors;
  if (!loads.length) return;
  for (const p of n.terminals) {
    if (p.role !== "input" && p.role !== "io") continue;
    const name = n.net(p.pin);
    if (n.direct.has(name)) continue;
    const peers = new Set([name]);
    for (const node of peers) for (const { a, b } of loads) {
      if (a === node && !n.direct.has(b)) peers.add(b);
      if (b === node && !n.direct.has(a)) peers.add(a);
    }
    if (peers.size === 1) continue;
    const own = n.outputs.filter(g => g.net === name);
    const remote = n.outputs.filter(g => g.net !== name && peers.has(g.net));
    if (remote.length && frames.some((f, i) => listening(p, f.pins, frames[i - 1]?.pins) &&
        !own.some(g => f.drives?.[g.pin] !== "Z") && remote.some(g => f.drives?.[g.pin] !== "Z"))) {
      throw new Error(p.pin + " receives a gate output through a load. Use a direct wire between logic pins.");
    }
  }
}

// Use the same fixed-drop test for signal bias and meter readings. A
// floating end or a reverse-biased LED leaves the open solution intact.
function conducts(volts: ReadonlyMap<string, number>, a: string, b: string, drop: number) {
  const va = volts.get(a), vb = volts.get(b);
  return va !== undefined && vb !== undefined && va - vb > drop + 1e-12;
}

// Integer edge times are rounded from seconds once per period and high interval.
// No dependence on display refresh or on the analog scope's sample spacing.
function inputs(n: Network, until: number, dc: boolean, manual?: Manual) {
  const drives: Drive[] = [];
  if (manual && !n.clocks.some(o => o.timer.id === manual.target)) {
    throw new Error("Choose a powered NE555 for the manual pulse.");
  }
  if (!n.ground) return drives;
  for (const { timer, net, pin } of n.clocks) {
    for (const edge of timerEdges(timer, dc ? 0 : until, manual)) {
      if (drives.length >= 4096) throw new Error("Too many clock edges. Shorten the logic trace.");
      drives.push({ ...edge, net, pin });
    }
  }
  const changes = new Map<number, Map<string, number>>();
  function schedule(s: Supply, time: number, volts: number) {
    if (drives.length >= 4096) throw new Error("Too many input edges. Shorten the logic trace.");
    drives.push({ time, pin: s.id + ".a", net: s.a, value: ttl(volts) });
    // A segment can cross its forward drop even if both phases are
    // the same TTL bit. Retain these analog-source edges in the trace.
    if (s.pulse && s.volts !== s.pulse.low && ttl(s.volts) === ttl(s.pulse.low)
        && n.displays.some(d => d.contacts.some(c => c.drive === s.a))) {
      const marker = "@phase:" + s.id;
      drives.push({ time, pin: marker, net: marker, value: volts === s.volts ? "1" : "0" });
    }
    if (!changes.has(time)) changes.set(time, new Map());
    changes.get(time)!.set(s.id, volts);
  }
  for (const s of n.supplies) {
    drives.push({ time: 0, pin: s.id + ".b", net: s.b, value: "0" });
    schedule(s, 0, s.volts);
    if (dc || !s.pulse) continue;
    const period = Math.round(s.pulse.period * 1e9), high = Math.round(s.pulse.period * s.pulse.duty * 1e9);
    if (!Number.isSafeInteger(period) || high < 1 || high >= period) {
      throw new Error(s.id + " needs at least 1 ns in each pulse phase and a representable period.");
    }
    for (let start = 0; start <= until; start += period) {
      if (start) schedule(s, start, s.volts);
      if (start + high <= until) schedule(s, start + high, s.pulse.low);
    }
  }
  // Determine weak pulls and divider levels before attaching the output loads.
  const nodes = new Set(n.terminals.filter(p => !["analog", "segment", "common"].includes(p.role))
    .map(p => n.net(p.pin)).filter(name => !n.direct.has(name)));
  if (n.resistors.length && !n.parallel && nodes.size) {
    const branches = [...n.supplies, ...n.resistors];
    const bias = prepare(branches, n.ground, 0);
    // An LED directly across two stiff rails cannot bias an input. Leave
    // its overconstraint to the meter so unrelated logic is still visible.
    const led = n.led && !(n.direct.has(n.led.a) && n.direct.has(n.led.b)) ? n.led : undefined;
    let clamped: typeof bias | undefined;
    const volts = new Map<string, number>();
    const last = new Map<string, Level>();
    for (const time of [...changes.keys()].sort((a, b) => a - b)) {
      for (const [pin, value] of changes.get(time)!) volts.set(pin, value);
      let solution = bias(volts);
      if (led && conducts(solution.volts, led.a, led.b, led.drop)) {
        clamped ??= prepare([...branches, led], n.ground, 0);
        solution = clamped(volts);
      }
      for (const net of nodes) {
        const v = solution.volts.get(net);
        if (v === undefined || last.get(net) === ttl(v)) continue;
        last.set(net, ttl(v));
        drives.push({ time, pin: "pull:" + net, net, value: ttl(v), weak: true });
      }
    }
  }
  return drives;
}

function run(n: Network, until: number, dc: boolean, manual?: Manual, watch?: string) {
  if (!Number.isSafeInteger(until) || until < 0) throw new Error("Use a nonnegative whole number of nanoseconds.");
  const { net, gates, terminals, diagnostics } = n;
  const result = simulateLogic(gates, inputs(n, until, dc, manual), until, watch);
  for (const [part, snapshot] of Object.entries(result.memories ?? {})) {
    if (snapshot.invalid) diagnostics.push({ code: "Indeterminate", part, pin: part + ".11",
      message: part + " skipped a write. Drive every address and data bit before /WE rises." });
  }
  if (result.frames.length * terminals.length > 2_000_000) {
    throw new Error("Too many pin readings. Shorten the logic trace.");
  }
  for (const warning of result.warnings) {
    const owner = terminals.find(p => net(p.pin) === warning.net);
    diagnostics.push({ ...warning, ...(owner ? { part: owner.part, pin: owner.pin } : {}) });
  }
  const digital = terminals.filter(p => p.role !== "analog");
  const ports = gates.filter(g => g.triState);
  for (const { pin, net: name } of ports) {
    if (n.direct.has(name) && result.frames.some(frame => frame.drivers[pin] !== "Z")) {
      diagnostics.push({ code: "SolverError", pin, net: name,
        message: pin + " drives a supply rail. Disable its output or disconnect it from the rail." });
    }
  }
  const frames = result.frames.map(({ time, levels, drivers, memory }): LogicFrame => {
    const pins = Object.fromEntries(digital.map(p => {
      const name = net(p.pin);
      return [p.pin, Object.hasOwn(levels, name) ? levels[name]! : "Z"] as const;
    }));
    const frame: LogicFrame = { time, pins };
    if (memory) frame.memory = memory;
    if (ports.length) frame.drives = Object.fromEntries(ports.map(({ pin }) => [pin, drivers[pin]!]));
    if (n.displays.length) frame.displays = Object.fromEntries(n.displays.map(screen =>
      [screen.id, illuminated(screen, levels, pins, dc ? 0 : time)]));
    return frame;
  });
  checkLoads(n, frames);
  const last = frames.at(-1)!;
  for (const p of terminals) {
    if (!listening(p, last.pins)) continue;
    const value = last.pins[p.pin];
    const floating = value === "Z";
    if (floating || value === "X") diagnostics.push({
      code: floating ? "FloatingInput" : "Indeterminate", pin: p.pin, part: p.part, net: net(p.pin),
      message: p.pin + " (" + p.name + ")" + (floating ? " is floating. Tie it to a signal, supply or ground."
        : " is unknown. Check for conflicting drivers, feedback or a voltage between 0.8 and 2 V."),
    });
  }
  return { frames, diagnostics, levels: result.frames.at(-1)!.levels, memories: result.memories };
}

export function logicTrace(circuit: Circuit, until: number, manual?: Manual, watch?: string) {
  const n = compile(expandNetworks(circuit));
  if (!n.terminals.length) throw new Error("Place an IC to trace logic.");
  const { frames, diagnostics, memories } = run(n, until, false, manual, watch);
  return { unit: "ns", until, frames, diagnostics, timers: n.clocks.map(o => o.timer), ...(memories && { memories }) };
}

export function keptImage(circuit: Circuit, until: number, id: string) {
  const { memories } = logicTrace(circuit, until);
  if (!memories || !Object.hasOwn(memories, id)) {
    throw new Error("Check power and ground on " + id + " before keeping writes.");
  }
  const contents = memories[id]!;
  if (contents.invalid) throw new Error("A write had an unknown address or data bit. Check the bus and try again.");
  return contents.image;
}

// One-way mixed model. Drive the load at typical TTL output voltages, then
// measure its current. Never invent an analog voltage for an unknown output.
function loaded(n: Network, circuit: Circuit, levels: Record<string, Level>, drives?: LogicFrame["drives"]): Reading | null {
  if (!n.ground || n.parallel || n.missingTimer) return null;
  // Restore the two sides of each switch so its branch current is measurable.
  const ends = (id: string) => ({ a: circuit.connections[id + ".a"]!, b: circuit.connections[id + ".b"]! });
  const branches: Part[] = [...n.supplies, ...n.resistors].map(p => ({ ...p, ...ends(p.id) }));
  branches.push(...n.links);
  for (const screen of n.displays) {
    const { lit } = illuminated(screen, levels, {});
    const common = circuit.connections[screen.id + ".3"] ?? "@" + screen.id + ".3";
    for (const { pin, letter } of screen.contacts) {
      if (!lit.includes(letter)) continue;
      const segment = circuit.connections[pin]!;
      branches.push({ id: pin, kind: "led", drop: segmentDrop,
        a: screen.anode ? common : segment, b: screen.anode ? segment : common });
    }
  }
  // Snapshot at startup. Hold C at its initial voltage, represent the
  // control divider by its unloaded potential, and ground DISCH only
  // when the internal discharge switch conducts.
  for (const { timer, capacitor } of n.clocks) {
    const pin = (number: number) => circuit.connections[timer.id + "." + number];
    branches.push({ ...capacitor, ...ends(capacitor.id) });
    const control = timer.id + ".5";
    branches.push({ kind: "source", id: control, a: pin(5) ?? "@" + control, b: pin(1)!, volts: timer.volts * 2 / 3 });
    if (timerEdges(timer, 0)[0]!.value === "0") {
      branches.push({ kind: "source", id: timer.id + ".7", a: pin(7)!, b: pin(1)!, volts: 0 });
    }
  }
  const switches = circuit.parts.filter(p => p.kind === "switch");
  for (const p of switches) {
    const { a, b } = ends(p.id);
    if (a && b && p.closed) branches.push({ ...p, a, b });
  }
  const used = new Set(n.direct);
  const outputs = new Map<string, Level>();
  const loads = new Set([...n.resistors, ...(n.led ? [n.led] : [])].flatMap(p => [p.a, p.b]));
  const unloaded = new Map<string, number>();
  for (const gate of n.outputs) {
    if (drives?.[gate.pin] === "Z") continue;
    const value = levels[gate.net]!;
    if (n.direct.has(gate.net)) return null;
    if (used.has(gate.net)) {
      n.diagnostics.push({ code: "SolverError", pin: gate.pin, net: gate.net,
        message: "Separate " + gate.pin + " from the other driver to measure load current." });
      return null;
    }
    used.add(gate.net);
    if (value !== "0" && value !== "1") {
      if (loads.has(gate.net)) {
        n.diagnostics.push({ code: "Indeterminate", pin: gate.pin, net: gate.net,
          message: "The load depends on " + gate.pin + ". Resolve its unknown level before measuring current." });
        return null;
      }
      continue;
    }
    const id = gate.pin.split(".")[0]!;
    const rail = n.decoderRails.get(id);
    const volts = value === "1" ? rail ?? 3.4 : rail ? 0 : 0.35;
    if (!loads.has(gate.net)) {
      // Logic inputs draw zero current. No matrix rows for open outputs,
      // even on a package with many channels or unused breadboard pins.
      unloaded.set(gate.net, volts);
      continue;
    }
    outputs.set(gate.pin, value);
    const a = circuit.connections[gate.pin] ?? gate.net;
    // A decoder's push-pull stage connects to a rail. Charge the actual
    // supply for every illuminated segment in either polarity.
    if (rail) branches.push({ kind: "switch", closed: true, id: gate.pin,
      a, b: circuit.connections[id + (value === "1" ? ".16" : ".8")]! });
    else branches.push({ kind: "source", id: gate.pin, volts, a, b: n.ground });
  }
  const inputs = new Map(branches.flatMap(p => p.kind === "source" ? [[p.id, p.volts] as const] : []));
  const solve = () => prepare(branches, n.ground!, 0)(inputs);
  let solution = solve();
  if (n.led) {
    const { drop, id } = n.led;
    const { a, b } = ends(id);
    if (conducts(solution.volts, a, b, drop)) {
      branches.push({ ...n.led, a, b });
      solution = solve();
    } else solution.amps.set(id, 0);
    if (solution.amps.get(id)! > 0.020000000001) n.diagnostics.push({
      code: "Overcurrent", part: id, message: id + " exceeds 20 mA. Increase the series resistance.",
    });
  }
  for (const [pin, level] of outputs) {
    const limit = n.decoderRails.has(pin.split(".")[0]!) ? decoderLimit * 1000 : level === "0" ? 8 : 0.4;
    if (Math.abs(solution.amps.get(pin)!) * 1000 > limit + 1e-9) n.diagnostics.push({
      code: "Overcurrent", pin, part: pin.split(".")[0]!,
      message: pin + " exceeds the modeled " + limit + " mA output limit. Increase the load resistance.",
    });
  }
  for (const gate of n.outputs) {
    if (drives?.[gate.pin] === "Z") continue;
    const v = unloaded.get(gate.net);
    if (v === undefined) continue;
    solution.volts.set(gate.net, v);
    solution.amps.set(gate.pin, 0);
  }
  for (const [pin, name] of Object.entries(circuit.connections)) {
    const v = unloaded.get(n.net(pin));
    if (v !== undefined) solution.volts.set(name, v);
  }
  for (const p of switches) if (!p.closed || unloaded.has(n.net(p.id + ".a"))) solution.amps.set(p.id, 0);
  for (const { bypass } of n.clocks) if (bypass) solution.amps.set(bypass.id, 0);
  return {
    volts: Object.fromEntries(solution.volts),
    amps: Object.fromEntries(solution.amps), warnings: n.diagnostics.map(d => d.message),
  };
}

export function inspectLogic(circuit: Circuit): Report {
  circuit = expandNetworks(circuit);
  const report: Report = { selection: circuit.selection, measurements: null, diagnostics: [] };
  try {
    const n = compile(circuit);
    report.diagnostics = n.diagnostics;
    const { frames, levels } = run(n, 18 * (n.gates.length + 1), true);
    report.logic = frames.at(-1)!;
    report.measurements = loaded(n, circuit, levels, report.logic.drives);
  } catch (error) {
    report.diagnostics.push({ code: "SolverError", message: error instanceof Error ? error.message : String(error) });
  }
  return report;
}
