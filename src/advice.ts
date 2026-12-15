import { pinsOf, type Circuit, type Device, type Diagnostic, type Report } from "./circuit.js";

export type Advice = { title: string; message: string; parts: readonly string[] };

function list(names: readonly string[]) {
  return names.slice(0, 4).join(", ") + (names.length > 4 ? " and " + (names.length - 4) + " more" : "");
}

const owners = (pins: readonly string[]) => [...new Set(pins.map(pin => pin.slice(0, pin.indexOf("."))))];

// The solver names the part that closed the loop, which depends on part order.
// Follow only the other ideal connections to locate the whole bypass.
function solverAdvice({ parts, connections }: Circuit, issue: Diagnostic): Advice {
  if (issue.ledConflict) return {
    title: issue.ledConflict.reason === "ambiguous" ? "Unknown current split" : "Missing series resistance",
    parts: issue.ledConflict.ids, message: issue.message,
  };
  if (issue.net) return {
    title: "Floating connection", message: issue.message,
    parts: owners(Object.keys(connections).filter(pin => connections[pin] === issue.net)),
  };
  const last = parts.find(p => p.id === issue.part);
  if (!last) {
    const devices = parts.filter(p => p.kind === "diode" || p.kind === "npn");
    if (devices.length) return {
      title: "No operating point", parts: devices.map(p => p.id), message: issue.message,
    };
    const ids = parts.map(p => p.id);
    return {
      title: "No reading", parts: ids,
      message: `The model cannot solve this circuit. Check ${list(ids)} for extreme values or a direct connection across the supply.`,
    };
  }
  // A conducting LED is added after the first solve, regardless of part order.
  const earlier = last.kind === "led" ? parts : parts.slice(0, parts.indexOf(last));
  const edges = earlier.filter(p => p.kind === "source" || p.kind === "inductor" || (p.kind === "switch" && p.closed));
  const seen = new Set<string>();
  function path(from: string, to: string): Device[] | undefined {
    if (from === to) return [];
    if (seen.has(from)) return;
    seen.add(from);
    for (const part of edges) {
      const a = connections[part.id + ".a"]!;
      const b = connections[part.id + ".b"]!;
      if (a !== from && b !== from) continue;
      const rest = path(a === from ? b : a, to);
      if (rest) return [part, ...rest];
    }
  }
  const rest = path(connections[last.id + ".a"]!, connections[last.id + ".b"]!);
  const loop = [last, ...(rest ?? [])];
  const ids = loop.map(p => p.id);
  const supply = loop.find(p => p.kind === "source");
  if (loop.filter(p => p.kind === "source").length > 1) return {
    title: "Conflicting supplies", parts: ids,
    message: "The supplies share a loop of ideal conductors. Add series resistance or separate their outputs.",
  };
  if (supply && last.kind === "led") return {
    title: "Conflicting voltages", parts: ids,
    message: `${supply.id} forces ${Math.abs(supply.volts)} V across ${last.id}. The model holds this LED at ${last.drop} V. Add a resistor in series with ${last.id}.`,
  };
  if (supply) return {
    title: "Short circuit", parts: ids,
    message: `${supply.id}.a connects to ${supply.id}.b with no resistance. Remove the bypass or put a resistor in the path.`,
  };
  if (loop.some(p => p.kind === "inductor")) return {
    title: "Inductor loop", parts: ids,
    message: `An ideal coil acts like a wire at steady DC. Add series resistance to determine how current divides through ${list(ids)}.`,
  };
  return {
    title: "Switch loop", parts: ids,
    message: `The model cannot determine current around the loop through ${list(ids)}. Open a switch or remove the extra connection.`,
  };
}

/** Explain only gaps and voltage differences we can establish from this circuit. */
export function advice(circuit: Circuit, report: Report): readonly Advice[] {
  const { parts, connections } = circuit;
  const { diagnostics, measurements } = report;
  if (parts.some(p => p.kind === "ic")) {
    const titles: Partial<Record<Diagnostic["code"], string>> = {
      MissingPower: "Check chip power", FloatingInput: "Floating input", Indeterminate: "Unknown level",
      Contention: "Opposing drivers", Unstable: "Unstable feedback", Overcurrent: "Too much current", MissingPin: "Open path",
    };
    const notes = diagnostics.map(d => {
      if (d.ledConflict) return solverAdvice(circuit, d);
      const affected = new Set<string>();
      if (d.part) affected.add(d.part.split(":")[0]!);
      if (d.net) {
        for (const owner of owners(Object.keys(connections).filter(pin => connections[pin] === d.net))) affected.add(owner);
        if (d.net.startsWith("@")) affected.add(d.net.slice(1).split(/[.:]/)[0]!);
      }
      return { title: titles[d.code] ?? "No reading", message: d.message, parts: [...affected] };
    });
    const passive = parts.every(p => p.kind !== "ic" ||
      (typeof p.chip !== "string" && p.chip.model.kind === "network"));
    return passive && measurements ? [...notes, ...darkLeds(circuit, measurements)] : notes;
  }
  const notes: Advice[] = [];
  const supplies = parts.filter(p => p.kind === "source");
  const leds = parts.filter(p => p.kind === "led");
  const unsupported = diagnostics.find(d => d.code === "Unsupported");
  if (unsupported) {
    const nonlinear = parts.some(p => p.kind === "npn" || p.kind === "diode");
    const affected = parts.length > 128 ? parts : nonlinear ? leds : supplies;
    return [{
      title: "Simplify the circuit", message: unsupported.message + " Remove extra parts to get a reading.",
      parts: affected.map(p => p.id),
    }];
  }
  for (const part of parts) {
    if (part.kind !== "diode" && part.kind !== "npn") continue;
    const warning = diagnostics.find(d => d.code === "Overcurrent" && d.part === part.id);
    if (warning) notes.push({
      title: "Too much current", parts: [part.id],
      message: warning.message + " Increase the series resistance. Choose Simulate damage to see an open failure.",
    });
    if (part.damaged) notes.push({
      title: part.id + " has failed open", parts: [part.id], message: "Choose Repair to restore this simulated part.",
    });
    const pins = pinsOf(part).map(pin => connections[pin]);
    if (pins.every(n => n && n === pins[0])) notes.push({
      title: part.id + " is bypassed", parts: [part.id],
      message: "Every lead shares a single connection. Move the leads to separate strips or remove the bypass wire.",
    });
  }
  const failure = diagnostics.find(d => d.code === "SolverError");
  if (failure) return [...notes, solverAdvice(circuit, failure)];
  if (diagnostics.some(d => d.code === "MissingSupply")) {
    const ids = parts.map(p => p.id);
    notes.push({
      title: "Missing power", parts: ids,
      message: `Add a DC supply to power ${ids.length ? list(ids) : "the circuit"}. Include a resistor in the loop.`,
    });
  }
  for (const led of leds) {
    if (!diagnostics.some(d => d.code === "Overcurrent" && d.part === led.id)) continue;
    // Only name an adjacent resistor if no other branch taps that connection.
    const series = [".a", ".b"].flatMap(side => {
      const net = connections[led.id + side];
      const neighbors = Object.keys(connections).filter(pin => connections[pin] === net);
      if (!net || neighbors.length !== 2) return [];
      return parts.filter(p => p.kind === "resistor" && neighbors.some(pin => pin.startsWith(p.id + ".")));
    })[0]?.id;
    notes.push({
      title: "Too much current", parts: series ? [led.id, series] : [led.id],
      message: `${led.id} exceeds this LED model’s 20 mA limit. Increase the series resistance${series ? " at " + series : ""} and measure again.`,
    });
  }

  // A pin alone on a breadboard strip is wired, but has no path to another part.
  const pins = Object.entries(connections);
  const counts = new Map<string, number>();
  for (const [, net] of pins) counts.set(net, (counts.get(net) ?? 0) + 1);
  const loose = diagnostics.flatMap(d => d.code === "MissingPin" && d.pin ? [d.pin] : []);
  for (const [pin, net] of pins) if (counts.get(net) === 1) loose.push(pin);
  if (loose.length) notes.push({
    title: "Open path", parts: owners(loose),
    message: `No other pin connects to ${list(loose)}. Trace the loop through a resistor and add the missing wires or jumpers.`,
  });
  if (!measurements) return notes;

  const bypassed = parts.filter(p => p.kind === "resistor" && connections[p.id + ".a"] === connections[p.id + ".b"])
    .map(p => p.id);
  if (bypassed.length) notes.push({
    title: "Bypassed resistance", parts: bypassed,
    message: `Both leads of ${list(bypassed)} share a connection. Move one lead to a different strip or remove the bypass wire.`,
  });
  // Look for a possible return path even with the switches closed and the LED conducting.
  // This also catches separate loops on each rail with no visibly loose ends.
  const source = supplies[0]!;
  if (!loose.length) {
    const reached = new Set([connections[source.id + ".a"]]);
    for (const net of reached) {
      for (const p of parts) {
        if (p === source) continue;
        const linked = pinsOf(p).map(pin => connections[pin]);
        if (linked.includes(net)) for (const n of linked) reached.add(n);
      }
    }
    if (!reached.has(connections[source.id + ".b"])) notes.push({
      title: "No return path", parts: [source.id],
      message: `Trace from ${source.id}.a through a resistor and back to ${source.id}.b. These two sides are disconnected.`,
    });
  }

  const open = parts.filter(p => p.kind === "switch" && !p.closed).map(p => p.id);
  if (open.length) notes.push({
    title: open.length === 1 ? open[0] + " is open" : "Open switches", parts: open,
    message: `Current cannot pass through ${list(open)}. Check for a resistor in the path before closing a switch.`,
  });
  const floating = new Set(diagnostics.filter(d => d.code === "Floating").map(d => d.net));
  const isolated = pins.filter(([, net]) => floating.has(net)).map(([pin]) => pin);
  if (isolated.length) notes.push({
    title: "Floating connection", parts: owners(isolated),
    message: `Voltage at ${list(isolated)} is undefined. Trace the path back to ${supplies[0]!.id} and check for gaps.`,
  });
  return [...notes, ...darkLeds(circuit, measurements)];
}

function darkLeds({ parts, connections }: Circuit, measurements: NonNullable<Report["measurements"]>) {
  const notes: Advice[] = [];
  for (const led of parts) {
    if (led.kind !== "led" || measurements.amps[led.id] !== 0) continue;
    const { id, drop } = led;
    const a = measurements.volts[connections[id + ".a"]!];
    const b = measurements.volts[connections[id + ".b"]!];
    if (typeof a === "number" && typeof b === "number") {
      const tolerance = 32 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b), drop);
      notes.push(a < b - tolerance ? {
        title: id + " is reversed", parts: [id],
        message: `The anode (${id}.a) has a lower voltage than the cathode (${id}.b). Swap the LED leads and use a series resistor.`,
      } : {
        title: id + " is off", parts: [id],
        message: `Measure ${id}.a relative to ${id}.b. This LED model needs more than ${drop} V across those pins to light.`,
      });
    }
  }
  return notes;
}
