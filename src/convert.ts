import { Equal } from "effect";
import { traceBench, baseHole, holePosition, occupiedHoles, type Bench, type Mounted } from "./bench.js";
import { sides, type Side } from "./circuit.js";
import { isDisplay, symbolExtent } from "./packages.js";
import { nets, nextDrawingId, terminal, type Drawing, type Node, type SymbolPart, type Wire } from "./drawing.js";

type Pins = Readonly<Record<string, string>>;

/** Require an exact bijection of electrical nets, independent of generated names.
 * A lone lead needs its strip too, or compilation would drop the connection. */
export function preservesConnections(drawing: Drawing, pins: Pins): boolean {
  const traced = nets(drawing);
  const physical = new Map<string, string>(), schematic = new Map<string, string>();
  const single = new Set<string>();
  for (const [pin, strip] of Object.entries(pins)) {
    const net = traced[pin];
    if (!net || physical.has(net) && physical.get(net) !== strip
      || schematic.has(strip) && schematic.get(strip) !== net) return false;
    if (physical.has(net)) single.delete(net);
    else single.add(net);
    physical.set(net, strip);
    schematic.set(strip, net);
  }
  for (const j of drawing.junctions) {
    const net = traced[j.id];
    if (!net || !physical.has(net)) return false;
    if (j.strip !== undefined) {
      if (physical.get(net) !== j.strip) return false;
      single.delete(net);
    }
  }
  return single.size === 0;
}

function originalHoles(item: Mounted) {
  const { part, a, b } = item;
  return part.kind === "ic" ? { a, b, holes: occupiedHoles(item) }
    : part.kind === "npn" ? { a, b, base: baseHole(item) } : { a, b };
}

/** Validate a worker's reply against the board before replacing a saved draft. */
export function matchesBoard(drawing: Drawing, bench: Bench): boolean {
  return drawing.symbols.length === bench.parts.length && drawing.symbols.every(({ part, origin }, i) => {
    const item = bench.parts[i]!;
    return Equal.equals(part, item.part) && Equal.equals(origin, originalHoles(item));
  }) && preservesConnections(drawing, traceBench(bench).pins);
}

type Contact = { item: Mounted; side: Side; pin: string; opposite: string };

// Walk from the positive lead, entering each part on the pin actually wired
// to the previous one. Reject branches, open ends and disconnected cycles.
function series(
  parts: readonly Mounted[], pins: Record<string, string>, groups: Map<string, Contact[]>,
) {
  const source = parts.find(item => item.part.kind === "source");
  if (!source || parts.length < 2 || parts.some(p => sides(p.part).length !== 2)) return;
  const path: Contact[] = [];
  let end = source.part.id + ".a";
  while (path.length < parts.length) {
    const pair = groups.get(pins[end]!)!;
    if (pair.length !== 2) return;
    const next = pair.find(contact => contact.pin !== end)!;
    if (next.item.part.kind === "source") {
      if (next.pin === source.part.id + ".b" && path.length === parts.length - 1) return { source, path };
      return;
    }
    path.push(next);
    end = next.opposite;
  }
}

/** Synchronous compact series layout and guaranteed track layout for fallback. */
export function fromBoard(bench: Bench): Drawing {
  return prepareConversion(bench).drawing;
}

export function prepareConversion(bench: Bench) {
  const { pins } = traceBench(bench);
  const ordered = bench.parts.toSorted((a, b) => a.part.id < b.part.id ? -1 : a.part.id > b.part.id ? 1 : 0);
  const display = (p: Mounted) => p.part.kind === "ic" && isDisplay(p.part.chip);
  const screens = ordered.filter(display).map(item => {
    const a = holePosition(bench, item.a), b = holePosition(bench, item.b);
    return { item, x: a.x + b.x, y: a.y + b.y };
  }).sort((a, b) => a.x - b.x || a.y - b.y);
  let index = 0;
  const parts = ordered.map(p => display(p) ? screens[index++]!.item : p);
  const groups = new Map<string, Contact[]>();
  for (const item of parts) {
    const id = item.part.id;
    for (const side of sides(item.part)) {
      const pin = id + "." + side;
      const net = pins[pin]!;
      if (!groups.has(net)) groups.set(net, []);
      groups.get(net)!.push({ item, side, pin, opposite: id + (side === "a" ? ".b" : ".a") });
    }
  }

  const symbols: SymbolPart[] = [], junctions: Node[] = [], wires: Wire[] = [];
  const nextId = nextDrawingId(parts);
  function place(item: Mounted, x: number, y: number, turn: number) {
    const symbol = { part: { ...item.part }, origin: originalHoles(item), at: { x, y }, turn };
    symbols.push(symbol);
    return symbol;
  }
  function junction(x: number, y: number, strip?: string) {
    const id = nextId("J");
    junctions.push({ id, at: { x, y }, ...(strip ? { strip } : {}) });
    return id;
  }
  function connect(...ends: string[]) {
    for (let i = 1; i < ends.length; i++) {
      wires.push({ id: nextId("W"), from: ends[i - 1]!, to: ends[i]!, bends: [] });
    }
  }

  const loop = series(parts, pins, groups);
  if (loop) {
    const { source, path } = loop;
    const right = Math.max(340, 220 + (path.length - 1) * 200);
    place(source, 100, 200, 1);
    let previous = junction(100, 80);
    connect(source.part.id + ".a", previous);
    for (const [i, contact] of path.slice(0, -1).entries()) {
      place(contact.item, 260 + i * 200, 80, contact.side === "a" ? 0 : 2);
      connect(previous, contact.pin);
      previous = contact.opposite;
    }
    const last = path.at(-1)!;
    place(last.item, right, 200, last.side === "a" ? 1 : 3);
    connect(previous, junction(right, 80), last.pin);
    connect(last.opposite, junction(right, 320), junction(100, 320), source.part.id + ".b");
  } else {
    // Each pin owns a column and each shared net owns a row. The contacts
    // are already in left-to-right order, so each track segment is drawn once.
    const tracks = [...groups.values()].filter(group => group.length > 1).length;
    const extent = (item: Mounted) => item.part.kind === "ic" ? symbolExtent(item.part) : 0;
    const gap = Math.max(parts.some(item => item.part.kind === "npn") ? 140 : 100, ...parts.map(p => extent(p) + 80));
    const y = 80 + gap + tracks * 40;
    let left = 20;
    const row = new Map(parts.map(item => {
      const half = extent(item) ? 140 + 2 * extent(item) : 100;
      left += half * 2;
      return [item, place(item, left - half, y, 0)];
    }));
    // Run the lower pins farther out before turning up, so no lead
    // crosses the package or obscures a terminal on the same side.
    function route({ item, side }: Contact) {
      const symbol = row.get(item)!;
      const end = terminal(symbol, side);
      if (item.part.kind !== "ic") return { x: end.x, bends: [] };
      const x = end.x + Math.sign(end.x - symbol.at.x) * (end.y - y + extent(item) + 20);
      return { x, bends: [{ x, y: end.y }] };
    }
    let track = y - gap;
    for (const [net, group] of groups) {
      const single = group.length === 1;
      let previous: string | undefined;
      for (const { item, side, pin, x, bends } of group.map(p => ({ ...p, ...route(p) })).sort((a, b) => a.x - b.x)) {
        const rise = extent(item) ? extent(item) + 40 : side === "base" ? 100 : 60;
        const node = single ? junction(x, y - rise, net) : junction(x, track);
        wires.push({ id: nextId("W"), from: pin, to: node, bends });
        if (previous) connect(previous, node);
        previous = node;
      }
      if (!single) track -= 40;
    }
  }
  // Preserve the original stamp order for numerical solves and diagnostics.
  // Only the visual arrangement needs the sorted and path traversal orders.
  const byId = new Map(symbols.map(symbol => [symbol.part.id, symbol]));
  const drawing: Drawing = { symbols: bench.parts.map(item => byId.get(item.part.id)!), junctions, wires };
  return { drawing, pins, series: !!loop, displays: screens.map(s => s.item.part.id) };
}
