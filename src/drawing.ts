import { Effect, Schema } from "effect";
import { Device, edit, emptyCircuit, pinsOf, type Circuit, type Edit, type Side } from "./circuit.js";
import { Id } from "./identity.js";
import { packagePins, pinOffset } from "./packages.js";

const Hole = Schema.String.check(Schema.isPattern(
  /^[A-Za-z][A-Za-z0-9_-]{0,63}\.([a-j]([1-9]|[12][0-9]|30)|(top|bottom)[+-](?!6$|12$|18$|24$)([1-9]|[12][0-9]))$/,
));
export const Point = Schema.Struct({ x: Schema.Finite, y: Schema.Finite });
export type Point = typeof Point.Type;
export const SymbolPart = Schema.Struct({
  part: Device,
  origin: Schema.optionalKey(Schema.Struct({
    a: Hole, b: Hole, base: Schema.optionalKey(Hole), holes: Schema.optionalKey(Schema.Array(Hole)),
  })),
  at: Point,
  turn: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })),
});
export type SymbolPart = typeof SymbolPart.Type;
export const Node = Schema.Struct({ id: Id, at: Point, strip: Schema.optionalKey(Hole) });
export type Node = typeof Node.Type;
export const Wire = Schema.Struct({
  id: Id, from: Schema.String, to: Schema.String, bends: Schema.Array(Point),
});
export type Wire = typeof Wire.Type;
export const Drawing = Schema.Struct({
  symbols: Schema.Array(SymbolPart),
  junctions: Schema.Array(Node),
  wires: Schema.Array(Wire),
});
export type Drawing = typeof Drawing.Type;

export const blank = (): Drawing => ({ symbols: [], junctions: [], wires: [] });

/** A user may already have named a part J1 or W1. */
export function nextDrawingId(parts: readonly Pick<SymbolPart, "part">[]) {
  const reserved = new Set(parts.map(item => item.part.id));
  const counters = { J: 0, W: 0 };
  return (prefix: "J" | "W") => {
    do { counters[prefix]++; } while (reserved.has(prefix + counters[prefix]));
    return prefix + counters[prefix];
  };
}

/** IDs are shared by everything selectable. Only pins and junctions can terminate a wire. */
export function checkDrawing(input: unknown): Drawing {
  const drawing = Schema.decodeUnknownSync(Drawing)(input, { onExcessProperty: "error" });
  const ids = new Set<string>();
  const endpoints = new Set<string>();
  function register(id: string) {
    if (ids.has(id)) throw new Error("Duplicate drawing ID " + id);
    ids.add(id);
  }
  for (const { part, origin } of drawing.symbols) {
    register(part.id);
    if (origin && part.kind === "ic" && origin.holes?.length !== packagePins(part).length) {
      throw new Error("Missing original pin locations for " + part.id);
    }
    for (const id of pinsOf(part)) endpoints.add(id);
  }
  for (const { id } of drawing.junctions) {
    register(id);
    endpoints.add(id);
  }
  for (const { id, from, to } of drawing.wires) {
    register(id);
    for (const end of [from, to]) {
      if (!endpoints.has(end)) throw new Error(id + " refers to unknown endpoint " + end);
    }
    if (from === to) throw new Error(id + " cannot connect " + from + " to itself.");
  }
  return drawing;
}

/** Quarter turns are clockwise in screen coordinates. */
export function terminal({ part, at, turn }: SymbolPart, pin: Side): Point {
  if (part.kind === "ic") {
    const { x, y } = pinOffset(part, Number(pin), turn);
    return { x: at.x + x, y: at.y + y };
  }
  const angle = pin === "base" ? (turn + 1) % 4 : turn;
  const delta = (pin === "b" ? 60 : -60) * (angle < 2 ? 1 : -1);
  return angle % 2 === 0 ? { x: at.x + delta, y: at.y } : { x: at.x, y: at.y + delta };
}

export function position(drawing: Drawing, endpoint: string): Point {
  const junction = drawing.junctions.find(node => node.id === endpoint);
  if (junction) return junction.at;
  const [id, pin] = endpoint.split(".");
  const symbol = drawing.symbols.find(item => item.part.id === id);
  if (symbol && pinsOf(symbol.part).includes(endpoint)) return terminal(symbol, pin as Side);
  throw new Error("Unknown endpoint " + endpoint);
}

export function path(drawing: Drawing, wire: Wire): readonly Point[] {
  return [position(drawing, wire.from), ...wire.bends, position(drawing, wire.to)];
}

/** A terminal can rotate to the far side of a two-lead part. Turn around
 * its body instead of drawing a false bridge through both terminals.
 * Keep these bends transient so rotating back restores the original route. */
export function visiblePath(drawing: Drawing, wire: Wire): readonly Point[] {
  const line = path(drawing, wire);
  function escape(id: string, pin: Point, next: Point): Point[] {
    if (!id.includes(".")) return [];
    const partId = id.split(".")[0];
    const owner = drawing.symbols.find(s => s.part.id === partId);
    if (!owner || owner.part.kind === "ic" || owner.part.kind === "npn") return [];
    const { x, y } = owner.at;
    const ux = Math.sign(pin.x - x), uy = Math.sign(pin.y - y);
    const dx = next.x - x, dy = next.y - y;
    if (ux * dy !== uy * dx || ux * dx + uy * dy >= -60) return [];
    // Use opposite sides for the two leads. The last turn sits one grid
    // step beyond the opposite pin, unless a bend is already there.
    const outer = Math.min(80, -(ux * dx + uy * dy));
    const side = (along: number) => ({ x: x + ux * along - uy * 60, y: y + uy * along + ux * 60 });
    const corner = { x: x - ux * outer, y: y - uy * outer };
    return [side(60), side(-outer), ...(corner.x === next.x && corner.y === next.y ? [] : [corner])];
  }
  const first = line[0]!, last = line.at(-1)!;
  const start = escape(wire.from, first, line[1]!);
  const end = escape(wire.to, last, line.at(-2)!);
  if (!start.length && !end.length) return line;
  // Two reversed neighbors can leave less than two grid steps between
  // their inner pins. Meet halfway instead of turning through either pin.
  if (!wire.bends.length && start.length && end.length && Math.hypot(first.x - last.x, first.y - last.y) <= 280) {
    const x = (first.x + last.x) / 2, y = (first.y + last.y) / 2;
    const mid = (p: Point) => first.y === last.y ? { x, y: p.y } : { x: p.x, y };
    return [first, start[0]!, mid(start[0]!), mid(end[0]!), end[0]!, last];
  }
  return [first, ...start, ...wire.bends, ...end.reverse(), last];
}

/** Only endpoint references connect. Crossings, bends and overlapping symbols never join nets. */
export function nets(drawing: Drawing): Readonly<Record<string, string>> {
  const links = new Map<string, string[]>();
  function link(a: string, b: string) {
    if (!links.has(a)) links.set(a, []);
    links.get(a)!.push(b);
  }
  for (const { from, to } of drawing.wires) {
    link(from, to);
    link(to, from);
  }

  const names = new Map<string, string>();
  for (const start of links.keys()) {
    if (names.has(start)) continue;
    // Prefer a terminal name so splitting a wire at a new junction preserves the net ID.
    const connected = new Set([start]);
    let pin: string | undefined;
    let first = start;
    for (const end of connected) {
      if (end.includes(".") && (pin === undefined || end < pin)) pin = end;
      if (end < first) first = end;
      for (const neighbor of links.get(end)!) connected.add(neighbor);
    }
    for (const end of connected) names.set(end, pin ?? first);
  }
  for (const wire of drawing.wires) names.set(wire.id, names.get(wire.from)!);
  return Object.fromEntries(names);
}

export function compileDrawing(drawing: Drawing): Circuit {
  const names = nets(drawing);
  const pins = Object.entries(names).filter(([id]) => id.includes("."));
  const counts = new Map<string, number>();
  for (const [, net] of pins) counts.set(net, (counts.get(net) ?? 0) + 1);
  // A generated strip is a physical conductor even with just one mounted lead.
  const strips = new Set(drawing.junctions.filter(j => j.strip).map(j => names[j.id]));
  // A passive package can drive a test point through its internal branches
  // even when the other end of the wire is just a bare junction.
  const taps = new Set(drawing.symbols.flatMap(({ part }) =>
    part.kind === "ic" && typeof part.chip !== "string" && part.chip.model.kind === "network"
      ? part.chip.pins.map(p => part.id + "." + p.number) : []));
  const commands: Edit[] = drawing.symbols.map(({ part }) => ({ _tag: "Place", part }));
  for (const [pin, net] of pins) {
    // A wire ending at an unused junction doesn't close a circuit.
    if (counts.get(net)! > 1 || strips.has(net) || taps.has(pin)) commands.push({ _tag: "Wire", pin, net });
  }
  return Effect.runSync(edit(emptyCircuit(), commands));
}

export function remove(drawing: Drawing, id: string): Drawing {
  const symbol = drawing.symbols.find(s => s.part.id === id);
  const incident = new Set([id, ...(symbol ? pinsOf(symbol.part) : [])]);
  return {
    symbols: drawing.symbols.filter(item => item.part.id !== id),
    junctions: drawing.junctions.filter(node => node.id !== id),
    wires: drawing.wires.filter(wire => wire.id !== id && !incident.has(wire.from) && !incident.has(wire.to)),
  };
}

/** Insert a junction on the chosen segment. The first half retains the original wire ID. */
export function split(
  drawing: Drawing, wireId: string, segment: number, at: Point, junctionId: string, newWireId: string,
): Drawing {
  const index = drawing.wires.findIndex(wire => wire.id === wireId);
  const wire = drawing.wires[index];
  if (!wire) throw new Error("Unknown wire " + wireId);
  // Only a deliberate split materializes the derived bends on this wire.
  const bends = visiblePath(drawing, wire).slice(1, -1);
  if (!Number.isInteger(segment) || segment < 0 || segment > bends.length) {
    throw new Error("Invalid segment " + segment + " on " + wireId);
  }
  const before = bends.slice(0, segment);
  const after = bends.slice(segment);
  const same = (point: Point | undefined) => point?.x === at.x && point.y === at.y;
  if (same(before.at(-1))) before.pop();
  if (same(after[0])) after.shift();
  const existing = drawing.junctions.find(node => node.id === junctionId);
  if (existing && !same(existing.at)) throw new Error("Junction " + junctionId + " is elsewhere.");
  return checkDrawing({
    symbols: drawing.symbols,
    junctions: existing ? drawing.junctions : [...drawing.junctions, { id: junctionId, at }],
    wires: [
      ...drawing.wires.slice(0, index),
      { id: wireId, from: wire.from, to: junctionId, bends: before },
      { id: newWireId, from: junctionId, to: wire.to, bends: after },
      ...drawing.wires.slice(index + 1),
    ],
  });
}
