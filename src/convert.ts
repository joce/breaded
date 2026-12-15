import { analyzeBench, baseHole, type Bench, type Mounted } from "./bench.js";
import { sides, type Side } from "./circuit.js";
import { terminal, type Drawing, type Node, type SymbolPart, type Wire } from "./drawing.js";

type Contact = { item: Mounted; side: Side; pin: string; opposite: string };

// Walk from the positive lead, entering each part on the pin actually wired
// to the previous one. Reject branches, open ends and disconnected cycles.
function series(
  parts: readonly Mounted[], pins: Record<string, string>, groups: Map<string, Contact[]>,
) {
  const source = parts.find(item => item.part.kind === "source");
  if (!source || parts.length < 2 || parts.some(p => p.part.kind === "npn")) return;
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

/** Make a detached drawing from the traced nets, independent of board geometry. */
export function fromBoard(bench: Bench): Drawing {
  const { pins } = analyzeBench(bench);
  const parts = bench.parts.toSorted((a, b) => a.part.id < b.part.id ? -1 : a.part.id > b.part.id ? 1 : 0);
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
  const reserved = new Set(parts.map(item => item.part.id));
  const counters = { J: 0, W: 0 };
  function nextId(prefix: "J" | "W") {
    let n = counters[prefix] + 1;
    while (reserved.has(prefix + n)) n++;
    counters[prefix] = n;
    return prefix + n;
  }
  function place({ part, a, b }: Mounted, x: number, y: number, turn: number) {
    const origin = part.kind === "npn" ? { a, b, base: baseHole({ part, a, b }) } : { a, b };
    const symbol = { part: { ...part }, origin, at: { x, y }, turn };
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
    const gap = parts.some(item => item.part.kind === "npn") ? 140 : 100;
    const y = 80 + gap + tracks * 40;
    const row = new Map(parts.map((item, i) => [item, place(item, 120 + i * 200, y, 0)]));
    let track = y - gap;
    for (const [net, group] of groups) {
      const single = group.length === 1;
      let previous: string | undefined;
      for (const { item, side, pin } of group) {
        const { x } = terminal(row.get(item)!, side);
        const node = single ? junction(x, y - (side === "base" ? 100 : 60), net) : junction(x, track);
        connect(pin, node);
        if (previous) connect(previous, node);
        previous = node;
      }
      if (!single) track -= 40;
    }
  }
  // Preserve the original stamp order for numerical solves and diagnostics.
  // Only the visual arrangement needs the sorted and path traversal orders.
  const byId = new Map(symbols.map(symbol => [symbol.part.id, symbol]));
  return { symbols: bench.parts.map(item => byId.get(item.part.id)!), junctions, wires };
}
