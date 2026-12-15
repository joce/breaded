import { Effect, Schema } from "effect";
import { npnBase, traceBoard } from "./board.js";
import { Device, edit, emptyCircuit, inspect, type Edit } from "./circuit.js";
import { Point } from "./drawing.js";
import { Id } from "./identity.js";

export const Board = Schema.Struct({
  id: Id, at: Point, turn: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 })), split: Schema.Boolean,
});
export type Board = typeof Board.Type;
export const Mounted = Schema.Struct({ part: Device, a: Schema.String, b: Schema.String });
export type Mounted = typeof Mounted.Type;
export const Color = Schema.Literals(["red", "blue", "green", "yellow", "black", "violet"]);
export type Color = typeof Color.Type;
export const Jumper = Schema.Struct({
  id: Id, from: Schema.String, to: Schema.String, bends: Schema.Array(Point), color: Color,
});
export type Jumper = typeof Jumper.Type;
export const Bench = Schema.Struct({
  boards: Schema.Array(Board), parts: Schema.Array(Mounted), jumpers: Schema.Array(Jumper),
});
export type Bench = typeof Bench.Type;

export const emptyBench = (): Bench => ({ boards: [], parts: [], jumpers: [] });

const boardId = (address: string) => address.slice(0, address.indexOf("."));

export function baseHole({ part, a, b }: Mounted): string {
  if (part.kind !== "npn") throw new Error(part.id + " has no base.");
  return npnBase(part.id, a, b);
}

export function occupiedHoles(item: Mounted): readonly string[] {
  return item.part.kind === "npn" ? [item.a, baseHole(item), item.b] : [item.a, item.b];
}

function trace({ boards, parts, jumpers }: Bench) {
  // The tracer checks board and package IDs. Jumpers are also selectable.
  const ids = new Set([...boards.map(board => board.id), ...parts.map(item => item.part.id)]);
  for (const { id } of jumpers) {
    if (ids.has(id)) throw new Error("Duplicate workbench ID " + id);
    ids.add(id);
  }
  const result = traceBoard({
    boards: boards.map(({ id, split }) => ({ id, split })),
    jumpers: jumpers.map(({ from, to }) => ({ from, to })),
    packages: parts.map(item => ({
      id: item.part.id, kind: item.part.kind === "npn" ? "npn" : "leads", holes: occupiedHoles(item),
      ...(item.part.kind === "led" || item.part.kind === "switch" ? { pitch: 2 } : {}),
    })),
  });
  for (const { part, a, b } of parts) {
    if (boardId(a) !== boardId(b)) {
      throw new Error(`${part.id}.a at ${a} and ${part.id}.b at ${b} must be on the same board. Use jumpers to link boards.`);
    }
  }
  return result;
}

export function checkBench(input: unknown): Bench {
  const bench = Schema.decodeUnknownSync(Bench)(input, { onExcessProperty: "error" });
  trace(bench);
  return bench;
}

export function analyzeBench(bench: Bench) {
  const { holes, pins } = trace(bench);
  const commands: Edit[] = bench.parts.map(({ part }) => ({ _tag: "Place", part }));
  // Even an isolated lead is connected to its strip and can be probed.
  for (const [pin, net] of Object.entries(pins)) commands.push({ _tag: "Wire", pin, net });
  const circuit = Effect.runSync(edit(emptyCircuit(), commands));
  return { circuit, report: inspect(circuit), holes, pins };
}

// Use the tracer's contact list so rail gaps never become drop targets.
const rows: Record<string, number> = {
  "top+": -180, "top-": -160, j: -110, i: -90, h: -70, g: -50, f: -30,
  e: 30, d: 50, c: 70, b: 90, a: 110, "bottom+": 160, "bottom-": 180,
};
const contacts = new Map<string, Point>();
const template = traceBoard({ boards: [{ id: "B", split: false }], packages: [], jumpers: [] });
for (const address of Object.keys(template.holes)) {
  const name = address.slice(2);
  const column = name.search(/\d/);
  contacts.set(name, { x: (Number(name.slice(column)) - 15.5) * 20, y: rows[name.slice(0, column)]! });
}

export function localHole(address: string): Point {
  const dot = address.indexOf(".");
  const point = dot > 0 && contacts.get(address.slice(dot + 1));
  if (!point) throw new Error("Unknown hole " + address);
  return point;
}

export function holePosition(bench: Bench, address: string): Point {
  const board = bench.boards.find(item => item.id === boardId(address));
  if (!board) throw new Error("Unknown board for " + address);
  let { x, y } = localHole(address);
  for (let i = 0; i < board.turn; i++) [x, y] = [-y, x];
  return { x: board.at.x + x, y: board.at.y + y };
}

function mounted(bench: Bench, id: string) {
  const item = bench.parts.find(item => item.part.id === id);
  if (!item) throw new Error("Unknown component " + id);
  return item;
}

function replace(bench: Bench, item: Mounted, a: string, b: string): Bench {
  return checkBench({ ...bench, parts: bench.parts.map(p => p === item ? { ...p, a, b } : p) });
}

// Preserve the actual lead spacing, including the trench and the rail margins.
function place(bench: Bench, item: Mounted, anchor: string, rotate: boolean): Bench {
  const a = localHole(item.a), b = localHole(item.b), origin = localHole(anchor);
  let dx = b.x - a.x, dy = b.y - a.y;
  if (rotate) [dx, dy] = [-dy, dx];
  for (const [name, point] of contacts) {
    if (point.x === origin.x + dx && point.y === origin.y + dy) {
      return replace(bench, item, anchor, boardId(anchor) + "." + name);
    }
  }
  throw new Error(`No hole for ${item.part.id}.b with ${item.part.id}.a at ${anchor}.`);
}

export function movePart(bench: Bench, id: string, newA: string): Bench {
  return place(bench, mounted(bench, id), newA, false);
}

export function rotatePart(bench: Bench, id: string): Bench {
  const item = mounted(bench, id);
  try {
    return place(bench, item, item.a, true);
  } catch {
    // If a quarter turn doesn't fit, reverse the part in its existing holes.
    return replace(bench, item, item.b, item.a);
  }
}

export function removeItem(bench: Bench, id: string): Bench {
  return {
    boards: bench.boards.filter(board => board.id !== id),
    parts: bench.parts.filter(({ part, a }) => part.id !== id && boardId(a) !== id),
    jumpers: bench.jumpers.filter(wire => wire.id !== id && boardId(wire.from) !== id && boardId(wire.to) !== id),
  };
}
