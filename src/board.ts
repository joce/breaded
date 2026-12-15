import * as Schema from "effect/Schema";
import { Id } from "./identity.js";

const Package = Schema.Struct({
  id: Id,
  kind: Schema.Literals(["leads", "npn", "dip"]),
  holes: Schema.Array(Schema.String),
  pitch: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(0))),
});

export const BoardLayout = Schema.Struct({
  boards: Schema.Array(Schema.Struct({ id: Id, split: Schema.Boolean })),
  jumpers: Schema.Array(Schema.Struct({ from: Schema.String, to: Schema.String })),
  packages: Schema.Array(Package),
});
export type BoardLayout = typeof BoardLayout.Type;

type Trace = { holes: Record<string, string>; pins: Record<string, string> };

const columns = 30;
const pinNames = { leads: ["a", "b"], npn: ["a", "base", "b"], dip: undefined } as const;

/** Trace metal strips and jumpers only. Component pins attach to nets without joining them. */
export function traceBoard(input: unknown): Trace {
  const layout = Schema.decodeUnknownSync(BoardLayout)(input, { onExcessProperty: "error" });
  const links = new Map<string, string>();
  const occupied = new Map<string, string>();
  const pins = new Map<string, string>();
  const ids = new Set<string>();
  function register(id: string) {
    if (ids.has(id)) throw new Error(`Duplicate board or package ID ${id}.`);
    ids.add(id);
  }

  // Each strip starts with its smallest hole ID as its own representative.
  for (const { id, split } of layout.boards) {
    register(id);
    for (let x = 1; x <= columns; x++) {
      for (const row of "abcdefghij") {
        links.set(`${id}.${row}${x}`, `${id}.${row <= "e" ? "a" : "f"}${x}`);
      }
      if (x % 6 === 0) continue; // A missing contact doesn't imply a rail break.
      for (const rail of ["top+", "top-", "bottom+", "bottom-"]) {
        links.set(`${id}.${rail}${x}`, `${id}.${rail}${split && x > 15 ? 16 : 1}`);
      }
    }
  }

  function occupy(hole: string, lead: string) {
    if (!links.has(hole)) throw new Error(`${lead} refers to unknown board or hole "${hole}".`);
    const owner = occupied.get(hole);
    if (owner) throw new Error(`${lead} cannot use ${hole}. It is occupied by ${owner}.`);
    occupied.set(hole, lead);
  }

  // Follow jumper links and shorten long chains as we trace them.
  function net(hole: string) {
    while (links.get(hole) !== hole) {
      const parent = links.get(hole)!;
      links.set(hole, links.get(parent)!);
      hole = parent;
    }
    return hole;
  }

  for (const { from, to } of layout.jumpers) {
    const wire = `jumper ${from} to ${to}`;
    occupy(from, wire);
    occupy(to, wire);
    const a = net(from);
    const b = net(to);
    // Canonical names are independent of jumper order and direction.
    if (a < b) links.set(b, a);
    if (b < a) links.set(a, b);
  }
  for (const part of layout.packages) {
    register(part.id);
    const count = part.holes.length;
    const names = pinNames[part.kind];
    if (names ? count !== names.length : count < 4 || count % 2 !== 0) {
      const expected = part.kind === "leads" ? "two pins" : part.kind === "npn"
        ? "three pins (collector, base, emitter)" : "an even number of pins (at least four)";
      throw new Error(`${part.id} needs ${expected}. Received ${count}.`);
    }
    part.holes.forEach((hole, index) => {
      const pin = part.id + "." + (names?.[index] ?? index + 1);
      occupy(hole, pin);
      pins.set(pin, net(hole));
    });
    checkFit(part);
  }
  // Resolve every contact, including empty holes that the learner can probe.
  const holes: Record<string, string> = {};
  for (const hole of links.keys()) holes[hole] = net(hole);
  return { holes, pins: Object.fromEntries(pins) };
}

// The center gap puts f three pitch units from e, instead of the usual one.
const rows = "abcde  fghij";
function terminal(hole: string) {
  const match = /^([^.]+)\.([a-j])([1-9]\d*)$/.exec(hole);
  if (!match || Number(match[3]) > columns) return undefined;
  const row = match[2]!;
  return { board: match[1]!, x: Number(match[3]), y: rows.indexOf(row), row };
}

/** The inline package has one terminal-strip contact between collector and emitter. */
export function npnBase(id: string, collector: string, emitter: string): string {
  const a = terminal(collector), b = terminal(emitter);
  if (!a || !b || a.board !== b.board || Math.hypot(a.x - b.x, a.y - b.y) !== 2) {
    throw new Error(`${id} needs three consecutive terminal holes in one row or column. ` +
      `Leave one hole for the base between the collector (${collector}) and emitter (${emitter}).`);
  }
  return `${a.board}.${rows[(a.y + b.y) / 2]}${(a.x + b.x) / 2}`;
}

function checkFit({ id, kind, holes, pitch }: typeof Package.Type) {
  if (kind === "npn") {
    const base = npnBase(id, holes[0]!, holes[2]!);
    if (holes[1] !== base) throw new Error(`${id}.base at ${holes[1]} must be at ${base}.`);
    if (pitch !== undefined && pitch !== 1) throw new Error(`${id} needs a pin pitch of 1.`);
    return;
  }
  if (kind === "leads") {
    if (pitch === undefined) return;
    const a = terminal(holes[0]!);
    const b = terminal(holes[1]!);
    // A diagonal computed by another tool may round to a neighboring float.
    if (!a || !b || a.board !== b.board || Math.abs(Math.hypot(a.x - b.x, a.y - b.y) - pitch) > 1e-12) {
      throw new Error(`${id}.a at ${holes[0]} and ${id}.b at ${holes[1]} must be ${pitch} grid units apart on one board's terminal strips.`);
    }
    return;
  }

  const first = terminal(holes[0]!);
  if (!first || (first.row !== "e" && first.row !== "f") || (pitch !== undefined && pitch !== 1)) {
    throw new Error(`${id}.1 at ${holes[0]} must start a DIP across rows e and f with a pin pitch of 1.`);
  }
  // Pin numbers run counterclockwise. Rotating the chip swaps rows and direction.
  const step = first.row === "e" ? 1 : -1;
  const opposite = first.row === "e" ? "f" : "e";
  holes.forEach((hole, i) => {
    const row = i < holes.length / 2 ? first.row : opposite;
    const x = first.x + step * Math.min(i, holes.length - 1 - i);
    const expected = `${first.board}.${row}${x}`;
    if (hole !== expected) {
      throw new Error(`${id}.${i + 1} at ${hole} must be at ${expected} to straddle the center gap in DIP pin order.`);
    }
  });
}
