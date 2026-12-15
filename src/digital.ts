import type { Circuit, Device, Diagnostic, Report } from "./circuit.js";
import { prepare, type Part, type Reading } from "./dc.js";
import { nand, simulateLogic, type Drive, type Gate, type Level } from "./logic.js";
import { ls00Gates, packagePins, type IC } from "./packages.js";
import { compileChip } from "./combinational.js";
import { oscillator, type Capacitor, type Oscillator } from "./astable.js";
import { timerEdges, type Manual } from "./timer.js";

export type LogicFrame = { time: number; pins: Record<string, Level> };
type Supply = Extract<Device, { kind: "source" }> & { a: string; b: string };
// Roundoff in a divider at exactly 0.8 V or 2 V can move the last bit.
const margin = 32 * Number.EPSILON;
const ttl = (v: number): Level => v <= 0.8 + margin ? "0" : v >= 2 - margin ? "1" : "X";

function gatesFor(part: IC, net: (pin: string) => string): Gate[] {
  const pin = (n: number) => part.id + "." + n;
  if (part.chip === "NE555") return [];
  if (part.chip !== "74LS00") {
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
function wiring({ parts, connections }: Circuit) {
  const parent = new Map<string, string>();
  function root(name: string) {
    while (parent.has(name)) name = parent.get(name)!;
    return name;
  }
  const net = (pin: string) => root(connections[pin] ?? "@" + pin);
  for (const part of parts) {
    if (part.kind !== "switch" || !part.closed) continue;
    const a = net(part.id + ".a"), b = net(part.id + ".b");
    if (a !== b) parent.set(a < b ? b : a, a < b ? a : b);
  }
  return net;
}

function compile(circuit: Circuit) {
  const { parts, connections } = circuit;
  if (parts.length > 128) throw new Error("Use up to 128 components in a logic circuit.");
  const net = wiring(circuit);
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
      case "source": supplies.push({ ...part, a, b }); break;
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
    return packagePins(chip).map(p => ({ ...p, pin: chip.id + "." + p.number, part: chip.id }));
  });
  const components = [...supplies, ...resistors, ...capacitors, ...(led ? [led] : [])];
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
      } else gates.push(...gatesFor(chip, net));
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
        && !terminals.some(p => p.role === "output" && touches(p.pin))) continue;
    throw new Error("Use " + c.id + " only as a 555 timing or control capacitor in a logic circuit.");
  }
  const outputs = [...gates, ...clocks];
  // Two ideal sources in parallel cannot tell us individual currents.
  // Keep each driver for the logic resolver, even across a short.
  const direct = new Set([ground, ...supplies.map(s => s.a)]);
  const parallel = direct.size <= supplies.length;
  if (parallel) diagnostics.push({ code: "SolverError", message: "Separate shorted or parallel voltage sources to measure current." });
  for (const gate of outputs) if (direct.has(gate.net)) {
    diagnostics.push({ code: "SolverError", pin: gate.pin, net: gate.net,
      message: gate.pin + " is wired directly to a supply rail. Disconnect the output from the rail." });
  }
  // Passive loads may influence a distinct input. A one-way solve cannot
  // infer that threshold from the supplies alone. Stop at stiff rails.
  const driven = new Set(outputs.map(g => g.net));
  const dependent = new Set([...driven].filter(node => !direct.has(node)));
  const loads = led ? [...resistors, led] : resistors;
  for (const node of dependent) {
    for (const { a, b } of loads) {
      if (node === a && !direct.has(b)) dependent.add(b);
      if (node === b && !direct.has(a)) dependent.add(a);
    }
  }
  for (const p of terminals) {
    if (p.role !== "input") continue;
    const name = net(p.pin);
    if (dependent.has(name) && !driven.has(name)) {
      throw new Error(p.pin + " receives a gate output through a load. Use a direct wire between logic pins.");
    }
  }
  return { net, terminals, supplies, ground, gates, clocks, outputs, missingTimer, direct, parallel, resistors, led, diagnostics };
}
type Network = ReturnType<typeof compile>;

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
  const nodes = new Set(n.terminals.filter(p => p.role !== "analog").map(p => n.net(p.pin)).filter(name => !n.direct.has(name)));
  if (n.resistors.length && !n.parallel && nodes.size) {
    const bias = prepare([...n.supplies, ...n.resistors], n.ground, 0);
    const volts = new Map<string, number>();
    const last = new Map<string, Level>();
    for (const time of [...changes.keys()].sort((a, b) => a - b)) {
      for (const [pin, value] of changes.get(time)!) volts.set(pin, value);
      const solution = bias(volts);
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

function run(n: Network, until: number, dc: boolean, manual?: Manual) {
  if (!Number.isSafeInteger(until) || until < 0) throw new Error("Use a nonnegative whole number of nanoseconds.");
  const { net, gates, terminals, diagnostics } = n;
  const result = simulateLogic(gates, inputs(n, until, dc, manual), until);
  if (result.frames.length * terminals.length > 2_000_000) {
    throw new Error("Too many pin readings. Shorten the logic trace.");
  }
  for (const warning of result.warnings) {
    const owner = terminals.find(p => net(p.pin) === warning.net);
    diagnostics.push({ ...warning, ...(owner ? { part: owner.part, pin: owner.pin } : {}) });
  }
  const digital = terminals.filter(p => p.role !== "analog");
  const frames = result.frames.map(({ time, levels }) => ({
    time, pins: Object.fromEntries(digital.map(p => {
      const name = net(p.pin);
      return [p.pin, Object.hasOwn(levels, name) ? levels[name]! : "Z"] as const;
    })),
  }));
  const last = frames.at(-1)!;
  for (const p of terminals) {
    if (p.role !== "input") continue;
    const value = last.pins[p.pin];
    const floating = value === "Z";
    if (floating || value === "X") diagnostics.push({
      code: floating ? "FloatingInput" : "Indeterminate", pin: p.pin, part: p.part, net: net(p.pin),
      message: p.pin + " (" + p.name + ")" + (floating ? " is floating. Tie it to a signal, supply or ground."
        : " is unknown. Check for conflicting drivers, feedback or a voltage between 0.8 and 2 V."),
    });
  }
  return { frames, diagnostics, levels: result.frames.at(-1)!.levels };
}

export function logicTrace(circuit: Circuit, until: number, manual?: Manual) {
  const n = compile(circuit);
  if (!n.terminals.length) throw new Error("Place an IC to trace logic.");
  const { frames, diagnostics } = run(n, until, false, manual);
  return { unit: "ns", until, frames, diagnostics, timers: n.clocks.map(o => o.timer) };
}

// One-way mixed model. Drive the load at typical TTL output voltages, then
// measure its current. Never invent an analog voltage for an unknown output.
function loaded(n: Network, circuit: Circuit, levels: Record<string, Level>): Reading | null {
  if (!n.ground || n.parallel || n.missingTimer) return null;
  // Restore the two sides of each switch so its branch current is measurable.
  const ends = (id: string) => ({ a: circuit.connections[id + ".a"]!, b: circuit.connections[id + ".b"]! });
  const branches: Part[] = [...n.supplies, ...n.resistors].map(p => ({ ...p, ...ends(p.id) }));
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
    const volts = value === "1" ? 3.4 : 0.35;
    if (!loads.has(gate.net)) {
      // Logic inputs draw zero current. No matrix rows for open outputs,
      // even on a package with many channels or unused breadboard pins.
      unloaded.set(gate.net, volts);
      continue;
    }
    outputs.set(gate.pin, value);
    branches.push({ kind: "source", id: gate.pin, volts,
      a: circuit.connections[gate.pin] ?? gate.net, b: n.ground });
  }
  const inputs = new Map(branches.flatMap(p => p.kind === "source" ? [[p.id, p.volts] as const] : []));
  const solve = () => prepare(branches, n.ground!, 0)(inputs);
  let solution = solve();
  if (n.led) {
    const { drop, id } = n.led;
    const { a, b } = ends(id);
    const va = solution.volts.get(a), vb = solution.volts.get(b);
    if (va !== undefined && vb !== undefined && va - vb > drop + 1e-12) {
      branches.push({ ...n.led, a, b });
      solution = solve();
    } else solution.amps.set(id, 0);
    if (solution.amps.get(id)! > 0.020000000001) n.diagnostics.push({
      code: "Overcurrent", part: id, message: id + " exceeds 20 mA. Increase the series resistance.",
    });
  }
  for (const [pin, level] of outputs) {
    const limit = level === "0" ? 8 : 0.4;
    if (Math.abs(solution.amps.get(pin)!) * 1000 > limit + 1e-9) n.diagnostics.push({
      code: "Overcurrent", pin, part: pin.split(".")[0]!,
      message: pin + " exceeds the modeled " + limit + " mA output limit. Increase the load resistance.",
    });
  }
  for (const gate of n.outputs) {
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
  const report: Report = { selection: circuit.selection, measurements: null, diagnostics: [] };
  try {
    const n = compile(circuit);
    report.diagnostics = n.diagnostics;
    const { frames, levels } = run(n, 10 * (n.gates.length + 1), true);
    report.logic = frames.at(-1)!;
    report.measurements = loaded(n, circuit, levels);
  } catch (error) {
    report.diagnostics.push({ code: "SolverError", message: error instanceof Error ? error.message : String(error) });
  }
  return report;
}
