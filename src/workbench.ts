import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import {
  Bench, Color, type Jumper, checkBench, emptyBench, holePosition, mountDip, movePart, occupiedHoles, removeItem, rotatePart,
} from "./bench.js";
import { Point } from "./drawing.js";
import { canConfigure, ChipChoice, Device } from "./circuit.js";
import { defaultDevice, unusedId } from "./sketch.js";
import { Meter, clip, idleMeter } from "./measure.js";
import { Playback, Transport, elapsed, stepClock, stopped } from "./timepiece.js";
import { invalidClockTime } from "./clock.js";

const Tool = Schema.Literals(["select", "pan", "source", "switch", "resistor", "led", "capacitor", "inductor", "diode", "npn", "ic", "jumper", "move", "from", "to"]);
export type Tool = typeof Tool.Type;
const Drag = Schema.Struct({ id: Schema.String, at: Point, end: Point, index: Schema.Int });
export const Workbench = Schema.Struct({
  instruction: Schema.Int,
  play: Playback,
  meter: Meter,
  bench: Bench, past: Schema.Array(Bench), future: Schema.Array(Bench),
  selected: Schema.String, tool: Tool, resume: Tool, first: Schema.String, color: Color,
  custom: Schema.NullOr(ChipChoice),
  hover: Schema.String, contact: Schema.String, drag: Schema.NullOr(Drag),
  offset: Point, zoom: Schema.Finite, notice: Schema.String, saved: Schema.Boolean,
  replacing: Schema.Boolean, generating: Schema.Boolean, expectedCopy: Schema.NullOr(Schema.String), hasCopy: Schema.Boolean,
  filing: Schema.Boolean, requires: Schema.Array(Schema.String), stored: Schema.NullOr(Schema.String),
  conflict: Schema.Boolean, recovery: Schema.Boolean,
});
export type Workbench = typeof Workbench.Type;
export const Act = UiSchema.TaggedEnum({
  Instruction: { step: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 16 })) },
  Control: { request: Transport },
  ClockAt: { request: Schema.Union([Transport, Schema.Literal("tick")]), now: Schema.Int },
  ClockStep: {}, ClockSet: { value: Schema.String },
  Meter: { meter: Meter }, Locate: { id: Schema.String },
  AddBoard: {}, Tool: { tool: Tool }, Pick: { id: Schema.String }, Hole: { address: Schema.String },
  PlaceChip: { chip: ChipChoice },
  Load: { bench: Bench },
  Drag: { id: Schema.String, at: Point, index: Schema.Int }, Motion: { point: Point, hover: Schema.String },
  Up: { point: Point }, Clear: {}, Cancel: {}, Rotate: {}, Flip: {}, Split: {}, Delete: {},
  Color: { color: Color }, ResetRoute: {}, Bend: {}, Toggle: {}, Value: { value: Schema.Finite },
  Configure: { part: Device }, SignalLimit: {},
  Undo: {}, Redo: {}, View: { delta: Schema.Finite },
  Resize: { delta: Schema.Finite, size: Point, top: Schema.optionalKey(Schema.Finite) },
  Saved: { result: Schema.Literals(["saved", "conflict", "blocked"]), text: Schema.String },
  Files: { open: Schema.Boolean },
  Imported: { bench: Bench, requires: Schema.Array(Schema.String), stored: Schema.String },
  Generate: {}, Replace: { expected: Schema.optionalKey(Schema.String) }, ConfirmReplace: {},
  CopyError: { notice: Schema.optionalKey(Schema.String) }, CopyTooLarge: {}, Copied: {},
});
export type Act = typeof Act.Type;

const idleCopy = { replacing: false, generating: false, expectedCopy: null };

export function initialBench(bench = emptyBench()): Workbench {
  return {
    play: stopped(), instruction: 0,
    bench, past: [], future: [], selected: "", tool: "select", resume: "select", first: "", hover: "", contact: "",
    color: "green", drag: null, offset: { x: 0, y: 0 }, zoom: 1, notice: "", saved: true, ...idleCopy, hasCopy: false,
    filing: false, requires: [], stored: null, conflict: false, recovery: false, meter: idleMeter(), custom: null,
  };
}

function reset(m: Workbench, selected = ""): Workbench {
  return { ...m, selected, tool: "select", custom: null, resume: "select", hover: "", contact: "", first: "", drag: null, notice: "",
    meter: { ...m.meter, picking: "" } };
}

function change(m: Workbench, bench: Bench, selected = m.selected): Workbench {
  return { ...reset(m, selected), bench: checkBench(bench), past: [...m.past.slice(-49), m.bench], future: [] };
}

function idFor(bench: Bench) {
  const ids = new Set([...bench.parts.map(p => p.part.id), ...bench.boards.map(b => b.id), ...bench.jumpers.map(w => w.id)]);
  return (prefix: string) => unusedId(ids, prefix);
}

function replaceWire(m: Workbench, edit: (wire: Jumper) => Jumper) {
  const jumpers = m.bench.jumpers.map(w => w.id === m.selected ? edit(w) : w);
  return change(m, { ...m.bench, jumpers });
}

function chooseHole(m: Workbench, address: string): Workbench {
  const { bench, selected, tool, first } = m;
  if (tool === "select" || tool === "pan") return { ...reset(m), contact: address };
  if (tool === "move") return change(m, movePart(bench, selected, address));
  if (tool === "from" || tool === "to") return replaceWire(m, w => ({ ...w, [tool]: address }));
  if (tool === "ic") {
    const chip = m.custom ?? "74LS00";
    // Replacing a just-removed package at the same pin 1 can retain its
    // probe name. Never copy the old chip's image or its internal state.
    const previous = m.past.at(-1);
    const removed = previous?.parts.find(p => p.a === address && p.part.kind === "ic" && p.part.chip === chip);
    const reuse = removed && previous?.parts.length === bench.parts.length + 1 &&
      ![...bench.boards, ...bench.jumpers, ...bench.parts.map(p => p.part)].some(p => p.id === removed.part.id);
    const id = reuse ? removed.part.id : idFor(bench)("U");
    const item = mountDip({ kind: "ic", id, chip }, address);
    return change(m, { ...bench, parts: [...bench.parts, item] }, item.part.id);
  }
  if (bench.parts.some(p => occupiedHoles(p).includes(address)) ||
      bench.jumpers.some(w => w.from === address || w.to === address)) {
    return { ...m, notice: address + " is occupied. Use a free hole on the same strip." };
  }
  if (!first || first === address) return { ...m, notice: "", first: first ? "" : address };
  const nextId = idFor(bench);
  if (tool === "jumper") {
    const wire = { id: nextId("W"), from: first, to: address, color: m.color, bends: [] };
    return change(m, { ...bench, jumpers: [...bench.jumpers, wire] }, wire.id);
  }
  const part = defaultDevice(tool, nextId);
  return change(m, { ...bench, parts: [...bench.parts, { part, a: first, b: address }] }, part.id);
}

const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Automatic bends follow the contacts until the user edits a handle. */
export function route(bench: Bench, wire: Jumper): readonly Point[] {
  const a = holePosition(bench, wire.from), b = holePosition(bench, wire.to);
  if (wire.bends.length) return [a, ...wire.bends, b];
  if (a.x === b.x || a.y === b.y) return [a, midpoint(a, b), b];
  const x = (a.x + b.x) / 2;
  return [a, { x, y: a.y }, { x, y: b.y }, b];
}

export function world(m: Workbench, p: Point): Point {
  return { x: (p.x - m.offset.x) / m.zoom, y: (p.y - m.offset.y) / m.zoom };
}

export function previewBench(m: Workbench) {
  const { drag, bench, offset, zoom } = m;
  if (!drag) return { bench, offset };
  const x = drag.end.x - drag.at.x, y = drag.end.y - drag.at.y;
  if (Math.hypot(x, y) < 3) return { bench, offset };
  if (!drag.id) return { bench, offset: { x: offset.x + x, y: offset.y + y } };
  const shift = (p: Point) => ({ x: Math.round(p.x + x / zoom), y: Math.round(p.y + y / zoom) });
  if (drag.index >= 0) {
    const jumpers = bench.jumpers.map(w => w.id !== drag.id ? w : {
      ...w, bends: route(bench, w).slice(1, -1).map((p, i) => i === drag.index ? shift(p) : p),
    });
    return { bench: { ...bench, jumpers }, offset };
  }
  const boards = bench.boards.map(b => b.id === drag.id ? { ...b, at: shift(b.at) } : b);
  return { bench: { ...bench, boards }, offset };
}

function resize(m: Workbench, size: Point, delta: number, toolbarBottom = 120) {
  const center = { x: size.x / 2, y: toolbarBottom + size.y / 2 };
  const adjust = (zoom: number, p: Point) => ({
    ...m, zoom, offset: { x: center.x - p.x * zoom, y: center.y - p.y * zoom },
  });
  if (delta) return adjust(Math.min(3, Math.max(0.01, m.zoom + delta)), world(m, center));
  if (!m.bench.boards.length) return adjust(1, { x: 0, y: 0 });
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  function bound({ x, y }: Point, w = 0, h = 0) {
    left = Math.min(left, x - w);
    right = Math.max(right, x + w);
    top = Math.min(top, y - h);
    bottom = Math.max(bottom, y + h);
  }
  for (const { at, turn } of m.bench.boards) bound(at, turn % 2 ? 210 : 350, turn % 2 ? 350 : 210);
  for (const wire of m.bench.jumpers) for (const p of wire.bends) bound(p);
  const available = (span: number) => span - Math.min(40, span / 5);
  const zoom = Math.min(1.4, available(size.x) / (right - left), available(size.y) / (bottom - top));
  return adjust(Math.max(0.01, zoom), { x: (left + right) / 2, y: (top + bottom) / 2 });
}

function step(m: Workbench, act: Act): Workbench {
  switch (act._tag) {
    case "Generate": case "ConfirmReplace":
      if (m.generating || m.replacing !== (act._tag === "ConfirmReplace") || !m.saved || !m.bench.parts.length || m.filing) return m;
      return { ...m, generating: true, replacing: false, drag: null, notice: "" };
    case "Replace": return { ...m, generating: false, replacing: true, hasCopy: true, expectedCopy: act.expected ?? null };
    case "CopyError": return { ...m, ...idleCopy, notice: act.notice ?? "Could not create a copy. Check browser storage and try again." };
    case "CopyTooLarge": return { ...m, ...idleCopy, notice: "The schematic copy exceeds 2 MiB or 24,000 elements. Simplify the board first." };
    case "Copied": return { ...m, ...idleCopy, hasCopy: true };
    case "Saved": return {
      ...m, ...idleCopy, saved: act.result === "saved", conflict: act.result === "conflict",
      stored: act.result === "saved" ? act.text : m.stored,
    };
    case "Cancel": return m.replacing || m.generating ? { ...m, ...idleCopy }
      : m.tool === "pan" ? { ...m, tool: m.resume, drag: null } : reset(m);
  }
  // Also block events queued before the modal made the rest of the editor inert.
  if (m.generating || m.replacing) return m;
  const { bench: b, past, future, selected } = m;
  const board = b.boards.find(item => item.id === selected);
  const mounted = b.parts.find(p => p.part.id === selected);
  switch (act._tag) {
    case "Instruction": return { ...m, instruction: act.step };
    case "Control": return m; // The editor timestamps the request with a command.
    case "ClockAt": {
      if (m.filing || (act.request === "tick" && m.play.last === null)) return m;
      const { ticks, next } = elapsed(m.play, act.request, act.now);
      if (!ticks) return act.request === "tick" ? m : { ...m, play: next,
        notice: act.request === "run" && m.notice === invalidClockTime ? "" : m.notice };
      const { bench } = stepClock(b, ticks);
      return { ...m, bench, play: next, notice: "", future: [],
        past: m.play.checkpoint ? [...past.slice(-49), b] : past };
    }
    case "ClockStep": case "ClockSet": {
      if (m.play.last !== null) return m;
      const { bench } = act._tag === "ClockStep" ? stepClock(b, 1) : stepClock(b, 0, act.value);
      return { ...m, bench, play: act._tag === "ClockStep" ? m.play : stopped(m.play.rate),
        notice: "", past: [...past.slice(-49), b], future: [] };
    }
    case "Motion": return { ...m, hover: act.hover, drag: m.drag && { ...m.drag, end: act.point } };
    case "Files": return { ...m, filing: act.open };
    case "SignalLimit": return { ...m, notice: "Reduce the amplitude or offset to keep both peaks within ±1000 V." };
    case "PlaceChip": return { ...reset(m), tool: "ic", custom: act.chip, filing: false };
    case "Imported": return {
      ...initialBench(act.bench), stored: act.stored, requires: act.requires, hasCopy: m.hasCopy,
    };
    case "View": return m;
    case "Resize": return resize(m, act.size, act.delta, act.top);
    case "Clear": return change({ ...m, meter: idleMeter() }, emptyBench(), "");
    case "Load": return change({ ...m, meter: idleMeter() }, act.bench, "");
    case "Undo": return m.first || !past.length ? reset(m) : {
      ...reset(m), bench: past.at(-1)!, past: past.slice(0, -1), future: [b, ...future],
    };
    case "Redo": return !future.length ? reset(m) : {
      ...reset(m), bench: future[0]!, past: [...past, b], future: future.slice(1),
    };
    case "AddBoard": {
      const id = idFor(b)("B");
      const x = b.boards.length ? Math.max(...b.boards.map(item => item.at.x)) + 760 : 0;
      const boards = [...b.boards, { id, at: { x, y: 0 }, turn: 0, split: false }];
      return change(m, { ...b, boards }, id);
    }
    case "Tool": {
      if (act.tool === "pan") return m.tool === "pan"
        ? { ...m, tool: m.resume, drag: null } : { ...m, tool: "pan", resume: m.tool, drag: null, meter: { ...m.meter, picking: "" } };
      if (m.tool === "pan" && act.tool === m.resume && !m.custom) return { ...m, tool: m.resume, drag: null };
      return { ...reset(m, ["from", "to", "move"].includes(act.tool) ? selected : ""), tool: act.tool };
    }
    case "Meter": return { ...reset(m, selected), meter: act.meter };
    case "Locate": case "Pick": return reset(m, act.id);
    case "Hole": return m.meter.picking ? { ...m, meter: clip(m.meter, act.address) } : chooseHole(m, act.address);
    case "Drag": {
      if (m.meter.picking) return m;
      const id = m.tool === "select" ? act.id : "";
      const base = id || m.tool === "select" ? reset(m, id) : m;
      return { ...base, drag: { id, index: act.index, at: act.at, end: act.at } };
    }
    case "Up": {
      if (!m.drag) return m;
      const { bench, offset } = previewBench({ ...m, drag: { ...m.drag, end: act.point } });
      return bench === b ? { ...m, offset, drag: null } : change(m, bench);
    }
    case "Delete": return selected ? change(m, removeItem(b, selected), "") : m;
    case "Split": case "Rotate": {
      if (board) {
        const edited = act._tag === "Split" ? { ...board, split: !board.split } : { ...board, turn: (board.turn + 1) % 4 };
        return change(m, { ...b, boards: b.boards.map(item => item === board ? edited : item) });
      }
      return mounted && act._tag === "Rotate" ? change(m, rotatePart(b, selected)) : m;
    }
    case "Flip": case "Toggle": case "Value": case "Configure": {
      if (!mounted) return m;
      const p = mounted.part;
      if (act._tag === "Value" && act.value <= 0 && p.kind !== "source") return { ...m, notice: "Enter a positive value." };
      const part = act._tag === "Configure" && canConfigure(p, act.part) ? act.part
        : act._tag === "Toggle" && p.kind === "switch" ? { ...p, closed: !p.closed }
        : act._tag === "Value" && p.kind === "source" ? { ...p, volts: act.value }
        : act._tag === "Value" && p.kind === "resistor" ? { ...p, ohms: act.value }
        : act._tag === "Value" && p.kind === "led" ? { ...p, drop: act.value } : p;
      const replacement = act._tag === "Flip" ? { part, a: mounted.b, b: mounted.a } : { ...mounted, part };
      return change(m, { ...b, parts: b.parts.map(item => item === mounted ? replacement : item) });
    }
    case "Color": {
      const next = { ...m, color: act.color };
      return b.jumpers.some(w => w.id === selected) ? replaceWire(next, w => ({ ...w, color: act.color })) : next;
    }
    case "ResetRoute": return replaceWire(m, w => ({ ...w, bends: [] }));
    case "Bend": return replaceWire(m, w => {
      const points = route(b, w);
      let max = -1, index = 1;
      points.slice(1).forEach((p, i) => {
        const length = Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y);
        if (length > max) { max = length; index = i + 1; }
      });
      const bends = points.slice(1, -1);
      bends.splice(index - 1, 0, midpoint(points[index - 1]!, points[index]!));
      return { ...w, bends };
    });
  }
}

/** A failed placement leaves the first lead and last good layout available for correction. */
export function updateBench(m: Workbench, act: Act): Workbench {
  try {
    const next = step(m, act);
    if (act._tag !== "ClockAt" && act._tag !== "ClockStep" && next.bench !== m.bench) {
      return { ...next, instruction: 0, play: stopped(next.play.rate) };
    }
    if (next.play.last !== null && (next.filing || next.replacing || next.generating || !next.saved)) {
      return { ...next, play: { ...next.play, last: null } };
    }
    return next;
  } catch (error) {
    return { ...m, play: { ...m.play, last: null }, drag: null, notice: error instanceof Error ? error.message : String(error) };
  }
}
