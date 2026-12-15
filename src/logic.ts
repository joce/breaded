export type Level = "0" | "1" | "X" | "Z";
export type MemorySnapshot = { image: string; invalid: boolean };
/** A package shares one cell across its output pins. Return the complete
 * next state, including any edge history. The first sample has no history. */
export type Cell = {
  sample: (previous: readonly Level[] | undefined, inputs: readonly Level[]) => readonly Level[];
  snapshot?: (state: readonly Level[]) => MemorySnapshot & { id: string };
};
export type Gate = {
  pin: string;
  net: string;
  inputs: readonly string[];
  /** Start disconnected until the first enable and direction decision. */
  triState?: boolean;
  cell?: Cell;
  // A combinational gate reads its inputs. A cell output reads the sampled state.
  evaluate: (values: readonly Level[]) => Level;
  rise: number;
  fall: number;
};
export type Drive = { time: number; pin: string; net: string; value: Level; weak?: boolean };
export type Frame = { time: number; levels: Record<string, Level>; drivers: Record<string, Level>; memory?: MemorySnapshot };
export type LogicWarning = { code: "Contention" | "Unstable"; net: string; message: string; time: number };

export function nand(inputs: readonly Level[]): Level {
  if (inputs.includes("0")) return "1";
  return inputs.every(value => value === "1") ? "0" : "X";
}

type Driver = { pin: string; net: string; value: Level; weak: boolean };
type Transition = { time: number; value: Level };

function byPin(a: { pin: string }, b: { pin: string }) {
  return a.pin < b.pin ? -1 : a.pin > b.pin ? 1 : 0;
}

function checkLevel(pin: string, value: Level) {
  if (!["0", "1", "X", "Z"].includes(value)) throw new Error(`Invalid logic level at ${pin}.`);
}

function prepare(gates: readonly Gate[], drives: readonly Drive[]) {
  const pins = new Map<string, Driver>();
  const nets = new Set<string>();
  const cells = new Map<Cell, { inputs: readonly string[]; state?: readonly Level[] }>();
  for (const { pin, net, inputs, rise, fall, evaluate, cell, triState } of gates) {
    if (pins.has(pin)) throw new Error(`Duplicate gate output pin ${pin}.`);
    if (![rise, fall].every(n => Number.isSafeInteger(n) && n > 0)) {
      throw new Error(`Gate ${pin} needs positive whole nanosecond delays.`);
    }
    if (!Array.isArray(inputs) || typeof evaluate !== "function") throw new Error(`Invalid gate ${pin}.`);
    if (cell) {
      const prior = cells.get(cell);
      if (!prior) cells.set(cell, { inputs });
      else if (prior.inputs.length !== inputs.length || prior.inputs.some((v, i) => v !== inputs[i])) {
        throw new Error(`Outputs sharing state must sample the same inputs at ${pin}.`);
      }
    }
    pins.set(pin, { pin, net, value: triState ? "Z" : "X", weak: false });
    nets.add(net);
    for (const input of inputs) nets.add(input);
  }
  const outputs = new Set(pins.keys());
  let previous: Drive | undefined;
  for (const drive of drives) {
    const { time, pin, net, value, weak } = drive;
    if (!Number.isSafeInteger(time) || time < 0) throw new Error(`Invalid drive time at ${pin}. Use whole ns from 0.`);
    checkLevel(pin, value);
    if (weak !== undefined && typeof weak !== "boolean") throw new Error(`Invalid drive strength at ${pin}.`);
    if (outputs.has(pin)) throw new Error(`Cannot apply a drive to gate output pin ${pin}.`);
    if (previous?.time === time && previous.pin === pin) throw new Error(`Duplicate drive at ${pin} at ${time} ns.`);
    if (pins.has(pin) && pins.get(pin)!.net !== net) throw new Error(`Pin ${pin} cannot drive different nets.`);
    pins.set(pin, { pin, net, value: "Z", weak: false });
    nets.add(net);
    previous = drive;
  }
  for (const name of [...nets, ...pins.keys()]) {
    if (typeof name !== "string" || !name.trim()) throw new Error("Pins and nets need nonblank names.");
  }
  const nodes = new Map([...nets].sort().map(net => [net, [] as Driver[]]));
  const drivers = [...pins.values()].sort(byPin);
  for (const driver of drivers) nodes.get(driver.net)!.push(driver);
  return { pins, nodes, drivers, cells };
}

function resolve(nodes: Map<string, Driver[]>, time: number, contention: Map<string, string>, warnings: LogicWarning[]) {
  const unknown = new Map<string, string>();
  const levels = new Map<string, Level>();
  for (const [net, attached] of nodes) {
    const strong = attached.some(d => !d.weak && d.value !== "Z");
    const active = attached.filter(d => d.value !== "Z" && (!strong || !d.weak));
    const low = active.filter(d => d.value === "0").map(d => d.pin);
    const high = active.filter(d => d.value === "1").map(d => d.pin);
    if (low.length && high.length) {
      const message = `Opposing drivers on ${net}. Low from ${low.join(", ")} and high from ${high.join(", ")}.`;
      if (contention.get(net) !== message) warnings.push({ code: "Contention", net, time, message });
      contention.set(net, message);
    } else contention.delete(net);
    if (active.length === 1 && active[0]!.value === "X") unknown.set(net, active[0]!.pin);
    levels.set(net, !active.length ? "Z" : low.length === active.length ? "0" :
      high.length === active.length ? "1" : "X");
  }
  return { levels: Object.fromEntries(levels), unknown };
}

// An odd ring of inverters can sit at X forever without producing a single
// event. Trace definite buffer/inverter relationships through unknown nets.
// Two cross-coupled inverters have even parity and can hold a stable bit.
function oddLoops(gates: readonly Gate[], levels: Frame["levels"], unknown: Map<string, string>) {
  const links = new Map<string, { input: string; invert: boolean; pin: string }>();
  for (const gate of gates) {
    if (gate.cell || unknown.get(gate.net) !== gate.pin) continue;
    const input = gate.inputs.find(net => levels[net] === "X");
    if (!input || gate.inputs.some(net => net !== input && levels[net] === "X")) continue;
    const test = (bit: Level) => gate.evaluate(gate.inputs.map(net => net === input ? bit : levels[net]!));
    const low = test("0"), high = test("1");
    if ((low === "0" && high === "1") || (low === "1" && high === "0")) {
      links.set(gate.net, { input, invert: low === "1", pin: gate.pin });
    }
  }
  const loops = new Map<string, string>();
  for (let net of links.keys()) {
    const path = new Map<string, boolean>();
    let inverted = false;
    while (links.has(net)) {
      const link = links.get(net)!;
      if (path.has(net)) {
        if (path.get(net) !== inverted) loops.set(net, link.pin);
        break;
      }
      path.set(net, inverted);
      inverted = inverted !== link.invert;
      net = link.input;
    }
    for (const visited of path.keys()) links.delete(visited);
  }
  return loops;
}

// Walk backwards from a changing output until we reach a feedback net.
// This avoids blaming a downstream indicator for the oscillation.
function oscillatingGate(gates: readonly Gate[], cycle: Frame[]) {
  const changing = new Map<string, Gate>();
  for (const gate of gates) {
    if (cycle.some(f => f.levels[gate.net] !== cycle[0]!.levels[gate.net]) &&
        cycle.some(f => f.drivers[gate.pin] !== cycle[0]!.drivers[gate.pin])) changing.set(gate.net, gate);
  }
  let gate = changing.values().next().value!;
  const seen = new Set<string>();
  while (!seen.has(gate.net)) {
    seen.add(gate.net);
    gate = changing.get(gate.inputs.find(net => changing.has(net))!)!;
  }
  return gate;
}

/** Times are integer ns, inclusive of until. Gate evaluators must be pure.
 * Commit one simultaneous batch before resolving nets and evaluating gates. */
export function simulateLogic(gates: readonly Gate[], drives: readonly Drive[], until: number, watch?: string): {
  frames: Frame[]; warnings: LogicWarning[];
  memories?: Record<string, MemorySnapshot>;
} {
  if (!Number.isSafeInteger(until) || until < 0) throw new Error("End time must be a nonnegative whole number of ns.");
  gates = [...gates].sort(byPin);
  drives = [...drives].sort((a, b) => a.time - b.time || byPin(a, b));
  const { pins, nodes, drivers, cells } = prepare(gates, drives);
  const target = watch && gates.find(g => g.cell?.snapshot && g.pin.startsWith(watch + "."))?.cell;
  const frames: Frame[] = [];
  const warnings: LogicWarning[] = [];
  const contention = new Map<string, string>();
  let loops = new Map<string, string>();
  const pending = new Map<string, Transition>();
  const seen = new Map<string, { frame: number; time: number }>();
  let oscillator: Gate | undefined;
  const width = pins.size + nodes.size + gates.reduce((n, g) => n + g.inputs.length, 0);
  const limit = Math.min(10_000, Math.floor(2_000_000 / Math.max(1, width)));
  let batches = 0;
  let index = 0;
  function nextTime() {
    // Skip redundant source samples without scanning every gate each time.
    while (index < drives.length) {
      const { pin, value, weak = false } = drives[index]!;
      const driver = pins.get(pin)!;
      if (driver.value !== value || driver.weak !== weak) break;
      index++;
    }
    let next = drives[index]?.time ?? Infinity;
    for (const event of pending.values()) next = Math.min(next, event.time);
    return next;
  }
  for (let time = 0; time <= until; time = nextTime()) {
    const external = drives[index]?.time === time;
    while (drives[index]?.time === time) {
      const { pin, value, weak = false } = drives[index++]!;
      const driver = pins.get(pin)!;
      driver.value = value;
      driver.weak = weak;
    }
    let changed = false;
    for (const [pin, event] of pending) {
      if (event.time !== time) continue;
      pins.get(pin)!.value = event.value;
      pending.delete(pin);
      changed = true;
    }
    if (++batches > limit) {
      const message = `Trace stopped at ${time} ns before recording this change. The limit of ${limit} event batches was reached.`;
      throw new Error(message + (oscillator ? " Unstable feedback at " + oscillator.pin + "." : "") + " Shorten the trace.");
    }
    if (external) {
      seen.clear();
      oscillator = undefined;
    }
    const { levels, unknown } = resolve(nodes, time, contention, warnings);
    const last = frames.at(-1);
    if (!last || changed || drivers.some(d => last.drivers[d.pin] !== d.value) ||
        Object.keys(levels).some(net => last.levels[net] !== levels[net])) {
      frames.push({ time, levels, drivers: Object.fromEntries(drivers.map(d => [d.pin, d.value])) });
    }

    // Sample each package exactly once from the same resolved nets. The
    // state lives in this run so reusing a circuit cannot resume a trace.
    for (const [cell, memory] of cells) {
      memory.state = cell.sample(memory.state, memory.inputs.map(net => levels[net]!));
      if (cell === target && cell.snapshot) {
        const { image, invalid } = cell.snapshot(memory.state);
        frames.at(-1)!.memory = { image, invalid };
      }
    }

    // Inertial delay: one pending transition per output, never postponed
    // by unrelated activity. A pulse exactly as wide as the delay passes.
    for (const gate of gates) {
      const { pin, rise, fall } = gate;
      const value = gate.evaluate(gate.cell ? cells.get(gate.cell)!.state! : gate.inputs.map(net => levels[net]!));
      checkLevel(pin, value);
      if (value === pins.get(pin)!.value) pending.delete(pin);
      else if (pending.get(pin)?.value !== value) {
        const delay = value === "1" ? rise : value === "0" ? fall : Math.max(rise, fall);
        pending.set(pin, { time: time + delay, value });
      }
      if (pending.has(pin)) unknown.delete(gate.net);
    }
    const current = oddLoops(gates, levels, unknown);
    for (const [net, pin] of current) {
      if (!loops.has(net)) warnings.push({ code: "Unstable", net, time,
        message: `Feedback through ${pin} inverts ${net} around the loop. No stable high or low exists with these inputs.` });
    }
    loops = current;
    // Between external changes a repeated state, including remaining
    // delays, proves that the same sequence of transitions will recur.
    if (pending.size && !oscillator) {
      const outputs = gates.map(({ pin }) => {
        const event = pending.get(pin);
        return pins.get(pin)!.value + (event ? event.value + (event.time - time) : "");
      }).join(",");
      const state = cells.size ? outputs + "|" + [...cells.values()].map(c => c.state!.join("")).join(",") : outputs;
      const start = seen.get(state);
      if (start === undefined) seen.set(state, { frame: frames.length - 1, time });
      else {
        oscillator = oscillatingGate(gates, frames.slice(start.frame));
        warnings.push({ code: "Unstable", net: oscillator.net, time,
          message: `Feedback through ${oscillator.pin} repeats every ${time - start.time} ns with these inputs.` });
      }
    }
  }
  const snapshots = new Map<string, MemorySnapshot>();
  for (const [cell, memory] of cells) {
    if (!cell.snapshot) continue;
    const { id, ...contents } = cell.snapshot(memory.state!);
    snapshots.set(id, contents);
  }
  return snapshots.size ? { frames, warnings, memories: Object.fromEntries(snapshots) } : { frames, warnings };
}
