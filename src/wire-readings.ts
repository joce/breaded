import { pinsOf, type Report } from "./circuit.js";
import type { Drawing, Wire } from "./drawing.js";
import { expandNetworks } from "./network.js";

export type WireReading = {
  id: string;
  from: string;
  to: string;
  volts: number | null;
  amps: number | null;
  reason: "loop" | "floating" | "unsupported" | "unavailable" | null;
};

/** Positive current leaves the wire and enters the device at this pin. */
function terminalCurrents(drawing: Drawing, amps: Readonly<Record<string, number>>) {
  const devices = drawing.symbols.map(s => s.part);
  // Keep pins distinct even on the same net. The usual expansion then maps
  // each passive package branch back to its numbered external pins.
  const { parts, connections } = expandNetworks({
    parts: devices, selection: null,
    connections: Object.fromEntries(devices.flatMap(pinsOf).map(pin => [pin, pin])),
  });
  // Logic models do not report a complete set of pin currents.
  if (parts.some(p => p.kind === "ic")) return "unsupported";
  const currents = new Map<string, number>();
  function add(terminal: string, current: number) {
    const pin = connections[terminal]!;
    currents.set(pin, (currents.get(pin) ?? 0) + current);
  }
  for (const { id, kind } of parts) {
    const current = amps[id]!;
    const base = kind === "npn" ? amps[id + ".base"]! : 0;
    if (!Number.isFinite(current) || !Number.isFinite(base)) return "unavailable";
    add(id + ".a", current);
    if (kind === "npn") add(id + ".base", base);
    add(id + ".b", -(current + base));
  }
  return currents;
}

/** A bridge is the only path into its subtree. By Kirchhoff's current
 * law its current equals the sum entering the devices on that side.
 * A second path permits an arbitrary circulating current around the loop. */
function bridgeCurrents(
  wires: readonly Wire[], currents: ReadonlyMap<string, number>, names: Readonly<Record<string, string>>,
) {
  const links = new Map<string, Wire[]>();
  function link(pin: string, wire: Wire) {
    if (!links.has(pin)) links.set(pin, []);
    links.get(pin)!.push(wire);
  }
  for (const wire of wires) {
    link(wire.from, wire);
    link(wire.to, wire);
  }

  const result = new Map<string, number>();
  const order = new Map<string, number>();
  // Iterative depth-first search so even a long chain of junctions is safe.
  // low is the earliest vertex reachable from the subtree via a back edge.
  const stack: { pin: string; via: Wire | null; next: number; low: number; amps: number; scale: number }[] = [];
  function enter(pin: string, via: Wire | null) {
    const low = order.size;
    order.set(pin, low);
    const amps = currents.get(pin) ?? 0;
    stack.push({ pin, via, next: 0, low, amps, scale: Math.abs(amps) });
  }
  // Root each net at its largest terminal current. This keeps an empty
  // spur exactly zero and avoids subtracting large currents for a tiny load.
  const roots = new Map<string, string>();
  for (const [pin, amps] of currents) {
    const net = names[pin];
    if (!net) continue;
    const root = roots.get(net);
    if (!root || Math.abs(amps) > Math.abs(currents.get(root)!)) roots.set(net, pin);
  }
  for (const pin of roots.values()) {
    enter(pin, null);
    while (stack.length) {
      const node = stack.at(-1)!;
      const wire = links.get(node.pin)![node.next++];
      if (wire) {
        if (wire === node.via) continue; // A parallel wire still counts.
        const other = wire.from === node.pin ? wire.to : wire.from;
        const seen = order.get(other);
        if (seen === undefined) enter(other, wire);
        else node.low = Math.min(node.low, seen);
        continue;
      }
      stack.pop();
      if (!node.via) continue;
      const parent = stack.at(-1)!;
      parent.amps += node.amps;
      parent.scale = Math.max(parent.scale, node.scale, Math.abs(node.amps));
      parent.low = Math.min(parent.low, node.low);
      if (node.low > order.get(parent.pin)!) {
        // A balanced bridge can leave a few ulps after subtraction.
        // Scale locally so even very small individual loads remain visible.
        const amps = Math.abs(node.amps) <= 32 * Number.EPSILON * node.scale ? 0 : node.amps;
        result.set(node.via.id, node.via.to === node.pin ? amps : -amps);
      }
    }
  }
  return result;
}

/** DC voltage is relative to the supply reference. Positive current flows from → to. */
export function wireReadings(
  drawing: Drawing, report: Report, names: Readonly<Record<string, string>>,
): WireReading[] {
  const reading = report.measurements;
  const terminals = reading ? terminalCurrents(drawing, reading.amps) : "unavailable";
  const flows = typeof terminals === "string" ? terminals : bridgeCurrents(drawing.wires, terminals, names);
  return drawing.wires.map(({ id, from, to }) => {
    const value = reading?.volts[names[id]!];
    const volts = Number.isFinite(value) ? value || 0 : null;
    const wire = { id, from, to, volts, amps: null };
    if (typeof flows === "string") return { ...wire, reason: flows };
    if (volts === null) return { ...wire, reason: "floating" };
    const amps = flows.get(id);
    if (amps === undefined) return { ...wire, reason: "loop" };
    if (!Number.isFinite(amps)) return { ...wire, reason: "unavailable" };
    return { ...wire, amps: amps || 0, reason: null };
  });
}
