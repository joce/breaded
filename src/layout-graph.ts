import type { ElkNode, ElkPort, ElkExtendedEdge } from "elkjs";
import { sides } from "./circuit.js";
import { terminal, type Point, type SymbolPart } from "./drawing.js";
import { isDecoder, packagePins } from "./packages.js";
import { layoutBounds } from "./layout-router.js";

type Pin = { id: string; symbol: SymbolPart; rank: number; at: Point };
type Block = { id: string; width: number; height: number; offsets: Map<string, Point> };
type Net = { pins: Pin[]; rail: boolean };
const snap = (value: number) => Math.round(value / 20) * 20;

// Direction is just a placement hint. Each electrical net remains undirected,
// including feedback paths, tri-state buses and the two ends of a resistor.
function connections(symbols: readonly SymbolPart[], pins: Readonly<Record<string, string>>) {
  const nets = new Map<string, Net>();
  for (const symbol of symbols) {
    const { part } = symbol;
    const roles = part.kind === "ic" ? packagePins(part) : [];
    for (const side of sides(part)) {
      const id = part.id + "." + side;
      const role = roles.find(p => p.number === Number(side))?.role;
      const rank = part.kind === "source" ? 5 : role === "output" ? 4 : role === "io" ? 2
        : part.kind === "resistor" && side === "b" ? 1 : 0;
      const at = terminal({ ...symbol, at: { x: 0, y: 0 } }, side);
      const pin = { id, symbol, rank, at };
      const name = pins[id]!;
      const net: Net = nets.get(name) ?? { pins: [], rail: false };
      net.pins.push(pin);
      if (role === "power" || role === "ground" || (part.kind === "source" && !part.pulse)) net.rail = true;
      nets.set(name, net);
    }
  }
  return nets;
}

// Only fold an unbranched decoder → seven series resistors → display into a
// column group. A tap, a shared resistor or a different circuit stays general.
function digitGroup(display: SymbolPart, mate: (id: string) => Pin | undefined) {
  if (display.part.kind !== "ic") return;
  const resistors: { lead: Pin; y: number }[] = [];
  let decoder: SymbolPart | undefined;
  for (const p of packagePins(display.part)) {
    if (p.role !== "segment" || p.name === "DP") continue;
    const lead = mate(display.part.id + "." + p.number);
    if (!lead || lead.symbol.part.kind !== "resistor") return;
    const other = lead.id.endsWith(".a") ? ".b" : ".a";
    const driver = mate(lead.symbol.part.id + other);
    if (!driver || driver.symbol.part.kind !== "ic" || !isDecoder(driver.symbol.part.chip)
      || driver.rank !== 4 || (decoder && decoder !== driver.symbol)) return;
    decoder = driver.symbol;
    resistors.push({ lead, y: driver.at.y });
  }
  if (!decoder || resistors.length !== 7) return;
  // The decoder and display expose a–g vertically, in a different order
  // from the physical package numbers. Follow the actual driver terminals.
  return { decoder, resistors: resistors.sort((a, b) => a.y - b.y).map(r => r.lead) };
}

function displayRow(displays: readonly SymbolPart[], mate: (id: string) => Pin | undefined, turns: Map<string, number>) {
  const offsets = new Map<string, Point>();
  let x = 0;
  // Place the readouts together even when their drivers are arbitrary logic.
  // Use a larger pitch when a resistor's value and name need separate lines.
  for (const display of displays) {
    const group = digitGroup(display, mate);
    if (group) {
      const step = group.resistors.some(({ symbol }) => {
        const b = layoutBounds(symbol);
        return b.bottom - b.top > 60;
      }) ? 140 : 60;
      offsets.set(group.decoder.part.id, { x, y: 0 });
      for (const [i, lead] of group.resistors.entries()) {
        offsets.set(lead.symbol.part.id, { x: x + 300, y: 20 + (i - 3) * step });
        turns.set(lead.symbol.part.id, lead.id.endsWith(".a") ? 2 : 0);
      }
      x += 600;
    }
    offsets.set(display.part.id, { x, y: 0 });
    x += 380;
  }
  return offsets;
}

function block(id: string, offsets: Map<string, Point>, byId: Map<string, SymbolPart>): Block {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (const [key, at] of offsets) {
    const bounds = layoutBounds({ ...byId.get(key)!, at });
    l = Math.min(l, bounds.left);
    r = Math.max(r, bounds.right);
    t = Math.min(t, bounds.top);
    b = Math.max(b, bounds.bottom);
  }
  for (const [key, p] of offsets) offsets.set(key, { x: p.x - l, y: p.y - t });
  return { id, offsets, width: r - l, height: b - t };
}

export function placementGraph(symbols: readonly SymbolPart[], pins: Readonly<Record<string, string>>, displays: readonly string[]) {
  const nets = connections(symbols, pins);
  function mate(id: string) {
    const ends = nets.get(pins[id]!)?.pins;
    if (ends?.length === 2) return ends.find(p => p.id !== id);
  }
  const byId = new Map(symbols.map(s => [s.part.id, s]));
  const turns = new Map<string, number>();
  const row = displayRow(displays.map(id => byId.get(id)!), mate, turns);
  const blocks: Block[] = [];
  // Internal ELK IDs have disjoint namespaces and never contain user input.
  for (const { part } of symbols) if (!row.has(part.id)) {
    blocks.push(block("n" + blocks.length, new Map([[part.id, { x: 0, y: 0 }]]), byId));
  }
  if (row.size) blocks.push(block("digits", row, byId));
  const owners = new Map<string, Block>();
  for (const b of blocks) for (const id of b.offsets.keys()) owners.set(id, b);
  const owner = (pin: Pin) => owners.get(pin.symbol.part.id)!;
  const links: { a: Pin; b: Pin; rail: boolean }[] = [];
  const rails = new Set<string>();
  for (const [name, net] of nets) {
    if (net.rail) rails.add(name);
    const [a, ...rest] = net.pins.toSorted((a, b) => b.rank - a.rank);
    if (!a) continue;
    const visited = new Set([owner(a)]);
    for (const b of rest) {
      if (visited.has(owner(b))) continue;
      links.push({ a, b, rail: net.rail });
      visited.add(owner(b));
    }
  }

  // Parallel signals between the same blocks can be treated as a bus for
  // ranking. The router always receives every pin of every original signal.
  function graph(bundle: boolean, includeRails: boolean): ElkNode {
    const ports = new Map(blocks.map(b => [b, new Map<string, ElkPort>()]));
    function port(pin: Pin) {
      const b = owner(pin);
      const list = ports.get(b)!;
      const known = list.get(pin.id);
      if (known) return known.id;
      const at = b.offsets.get(pin.symbol.part.id)!;
      const top = b.id === "digits" && b.offsets.size > 1;
      const side = top || pin.at.y < 0 && pin.at.x === 0 ? "NORTH"
        : pin.at.x < 0 ? "WEST" : pin.at.x > 0 ? "EAST" : "SOUTH";
      const x = top ? at.x + pin.at.y / 2 : at.x + pin.at.x;
      const y = top ? 0 : at.y + pin.at.y;
      const id = b.id + "p" + list.size;
      list.set(pin.id, { id, x, y, width: 0, height: 0, layoutOptions: { "elk.port.side": side } });
      return id;
    }
    const edges: ElkExtendedEdge[] = [];
    const buses = new Set<string>();
    for (const { a, b, rail } of links) {
      if (rail && !includeRails) continue;
      const pair = owner(a).id + "/" + owner(b).id;
      if (bundle && !rail && buses.has(pair)) continue;
      if (!rail) buses.add(pair);
      edges.push({ id: "e" + edges.length, sources: [port(a)], targets: [port(b)] });
    }
    const children = blocks.map(b => ({
      id: b.id, width: b.width, height: b.height, ports: [...ports.get(b)!.values()],
      layoutOptions: { "elk.portConstraints": "FIXED_POS" },
    }));
    return { id: "root", children, edges };
  }

  function unpack(result: ElkNode, spacing: number): SymbolPart[] {
    const positions = new Map(result.children?.map(n => [n.id, n]));
    return symbols.map(symbol => {
      const id = symbol.part.id;
      const b = owners.get(id)!;
      const n = positions.get(b.id);
      if (!n || !Number.isFinite(n.x) || !Number.isFinite(n.y)) throw new Error("Missing block position");
      const delta = b.offsets.get(id)!;
      const x = snap((n.x! + b.width / 2) * spacing - b.width / 2 + delta.x);
      const y = snap((n.y! + b.height / 2) * spacing - b.height / 2 + delta.y);
      return { ...symbol, at: { x, y }, turn: turns.get(id) ?? symbol.turn };
    });
  }
  return { graph, unpack, rails };
}
