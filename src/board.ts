import * as Schema from "effect/Schema";
import { Id } from "./identity.js";

const Package = Schema.Struct({
  id: Id,
  kind: Schema.Literals(["leads", "dip"]),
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
    for (let x = 1; x <= 30; x++) {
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
    if (part.kind === "leads" ? count !== 2 : count < 4 || count % 2 !== 0) {
      const expected = part.kind === "leads" ? "two pins" : "an even number of pins (at least four)";
      throw new Error(`${part.id} needs ${expected}. Received ${count}.`);
    }
    part.holes.forEach((hole, index) => {
      const pin = part.id + "." + (part.kind === "leads" ? "ab"[index] : index + 1);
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

// Convert an already validated terminal hole to grid coordinates. The center
// gap puts f three pitch units from e, instead of the usual one.
function terminal(hole: string) {
  const match = /^([^.]+)\.([a-j])(\d+)$/.exec(hole);
  if (!match) return undefined;
  const row = match[2]!;
  return { board: match[1]!, x: Number(match[3]), y: "abcde  fghij".indexOf(row), row };
}

function checkFit({ id, kind, holes, pitch }: typeof Package.Type) {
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
