import { Schema } from "effect";
import { hidden, wireGaps } from "./wire-gaps.js";
import { nets } from "./drawing.js";
import { UiSchema } from "effect/ui";
import { canConfigure, ChipChoice, Device, pinsOf, sides } from "./circuit.js";
import { Meter, clip, idleMeter } from "./measure.js";
import { Drawing, Point, blank, checkDrawing, visiblePath, remove, split, terminal } from "./drawing.js";

const Tool = Schema.Literals(["select", "pan", "junction", "source", "resistor", "switch", "led", "capacitor", "inductor", "diode", "npn", "ic"]);
export type Tool = typeof Tool.Type;
const Drag = Schema.Struct({ id: Schema.String, start: Point, position: Point, index: Schema.Int });
const Pending = Schema.Struct({ from: Schema.String, bends: Schema.Array(Point) });

export const Sketch = Schema.Struct({
  meter: Meter,
  voltage: Schema.Boolean, current: Schema.Boolean,
  drawing: Drawing,
  copy: Schema.Boolean,
  stored: Schema.NullOr(Schema.String), conflict: Schema.Boolean, recovery: Schema.Boolean,
  filing: Schema.Boolean, requires: Schema.Array(Schema.String),
  past: Schema.Array(Drawing),
  future: Schema.Array(Drawing),
  tool: Tool,
  custom: Schema.NullOr(ChipChoice),
  selected: Schema.String,
  pending: Schema.NullOr(Pending),
  drag: Schema.NullOr(Drag),
  cursor: Point,
  offset: Point,
  zoom: Schema.Number,
  minimumZoom: Schema.Number,
  notice: Schema.String,
  saved: Schema.Boolean,
});
export type Sketch = typeof Sketch.Type;
export const Action = UiSchema.TaggedEnum({
  Overlay: { layer: Schema.Literals(["voltage", "current"]) },
  Meter: { meter: Meter }, Locate: { id: Schema.String },
  Tool: { tool: Tool },
  PlaceChip: { chip: ChipChoice },
  Down: { point: Point, target: Schema.String, index: Schema.Int },
  Motion: { point: Point },
  Up: { point: Point },
  Endpoint: { id: Schema.String },
  Select: { id: Schema.String },
  Rotate: {}, Delete: {}, Clear: {}, Undo: {}, Redo: {}, Cancel: {},
  SetValue: { value: Schema.Finite },
  Configure: { part: Device }, SignalLimit: {},
  Toggle: {},
  Pan: { delta: Point },
  Zoom: { delta: Schema.Finite, center: Point },
  Nudge: { delta: Point },
  Fit: { size: Point, top: Schema.Finite },
  Reveal: { id: Schema.String, size: Point, top: Schema.Finite },
  View: { delta: Schema.Number },
  Saved: { result: Schema.Literals(["saved", "conflict", "blocked"]), text: Schema.String },
  Load: { drawing: Drawing },
  Files: { open: Schema.Boolean },
  Imported: { drawing: Drawing, requires: Schema.Array(Schema.String), stored: Schema.String },
});
export type Action = typeof Action.Type;

export function start(drawing = blank()): Sketch {
  return {
    drawing, copy: false, stored: null, conflict: false, past: [], future: [], selected: "", tool: "select", drag: null, pending: null,
    cursor: { x: 400, y: 340 }, zoom: 1, minimumZoom: 0.25, offset: { x: 0, y: 0 }, notice: "", saved: true,
    filing: false, requires: [], recovery: false, meter: idleMeter(), custom: null, voltage: false, current: false,
  };
}

const snap = (n: number) => Math.round(n / 20) * 20;
export const grid = (m: Sketch, point: Point) => ({
  x: snap((point.x - m.offset.x) / m.zoom), y: snap((point.y - m.offset.y) / m.zoom),
});
const plus = (a: Point, b: Point) => ({ x: a.x + b.x, y: a.y + b.y });
const minus = (a: Point, b: Point) => ({ x: a.x - b.x, y: a.y - b.y });

export function unusedId(ids: ReadonlySet<string>, prefix: string) {
  let n = 1;
  while (ids.has(prefix + n)) n++;
  return prefix + n;
}

function nextId(drawing: Drawing, prefix: string) {
  return unusedId(new Set([
    ...drawing.symbols.map(item => item.part.id), ...drawing.junctions.map(j => j.id), ...drawing.wires.map(w => w.id),
  ]), prefix);
}

function commit(m: Sketch, drawing: Drawing, selected: string): Sketch {
  return {
    ...m, drawing, selected, past: [...m.past.slice(-49), m.drawing], future: [],
    drag: null, pending: null, tool: "select", custom: null, notice: "",
  };
}

function endpoint(m: Sketch, id: string, drawing = m.drawing): Sketch {
  if (!drawing.junctions.some(j => j.id === id) &&
      !drawing.symbols.some(s => pinsOf(s.part).includes(id))) {
    return { ...m, notice: "Choose an existing terminal or junction." };
  }
  if (!m.pending) return { ...m, pending: { from: id, bends: [] }, tool: "select", selected: "" };
  if (m.pending.from === id) return { ...m, pending: null };
  const wire = { ...m.pending, to: id, id: nextId(drawing, "W") };
  return commit(m, { ...drawing, wires: [...drawing.wires, wire] }, wire.id);
}

export function newPart(drawing: Drawing, kind: Device["kind"], chip?: typeof ChipChoice.Type | null): Device {
  if (kind === "ic" && chip) return { kind, id: nextId(drawing, "U"), chip };
  return defaultDevice(kind, prefix => nextId(drawing, prefix));
}

export function defaultDevice(kind: Device["kind"], name: (prefix: string) => string): Device {
  switch (kind) {
    case "resistor": return { kind, id: name("R"), ohms: 330 };
    case "inductor": return { kind, id: name("L"), henries: 0.01 };
    case "capacitor": return { kind, id: name("C"), farads: 0.0001, initial: 0 };
    case "diode": return { kind, id: name("D"), saturation: 1e-12, ideality: 1.5, limit: 0.02 };
    case "ic": return { kind, id: name("U"), chip: "74LS00" };
    case "npn": return { kind, id: name("Q"), saturation: 1e-14, beta: 100, reverseBeta: 1, limit: 0.1 };
    case "led": return { kind, id: name("D"), drop: 2 };
    case "source": return { kind, id: name("V"), volts: 5 };
    case "switch": return { kind, id: name("S"), closed: true };
  }
}

// Test the unsnapped pointer against actual intersections before snapping.
// A diagonal can cross another wire between grid points.
function crossing(d: Drawing, target: string, a: Point, b: Point, pointer: Point) {
  const cross = (p: Point, q: Point) => p.x * q.y - p.y * q.x;
  const r = minus(b, a);
  let closest = 7; // half the SVG hit width
  const names = nets(d);
  let result: Point | undefined;
  for (const w of d.wires) {
    if (w.id === target) continue;
    const line = visiblePath(d, w);
    for (let i = 1; i < line.length; i++) {
      const start = line[i - 1]!;
      const s = minus(line[i]!, start);
      const denom = cross(r, s);
      if (!denom) continue;
      const diff = minus(start, a);
      const t = cross(diff, s) / denom, u = cross(diff, r) / denom;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      const p = plus(a, { x: t * r.x, y: t * r.y });
      const distance = Math.hypot(p.x - pointer.x, p.y - pointer.y);
      if (distance <= closest && (hidden(wireGaps(d, names, line, w.id), p)
        || hidden(wireGaps(d, names, [a, b], target), p))) continue;
      if (distance <= closest) { closest = distance; result = p; }
    }
  }
  return result;
}

function press(m: Sketch, { target, index, point }: Extract<Action, { _tag: "Down" }>): Sketch {
  const at = grid(m, point);
  const d = m.drawing;
  const { tool, pending } = m;
  const drag = { id: target, position: point, start: point, index };
  if (tool === "pan") return { ...m, drag: { ...drag, id: "" } };
  const wire = d.wires.find(w => w.id === target);
  if (wire && (pending || tool === "junction")) {
    const id = nextId(d, "J");
    const points = visiblePath(d, wire);
    const a = points[index], b = points[index + 1];
    if (!a || !b) return { ...m, notice: "Choose a wire segment." };
    const delta = minus(b, a);
    const length2 = delta.x ** 2 + delta.y ** 2;
    const pointer = {
      x: (point.x - m.offset.x) / m.zoom, y: (point.y - m.offset.y) / m.zoom,
    };
    const hit = crossing(d, target, a, b, pointer);
    // Snapping next to a crossing must never short an adjacent net.
    const p = !hit && crossing(d, target, a, b, at) ? pointer : at;
    const t = length2 ? Math.max(0, Math.min(1, ((p.x-a.x)*delta.x + (p.y-a.y)*delta.y) / length2)) : 0;
    if (!hit && t === 0 && index === 0) return endpoint(m, wire.from);
    if (!hit && t === 1 && index === points.length - 2) return endpoint(m, wire.to);
    const junction = hit ?? plus(a, { x: t * delta.x, y: t * delta.y });
    const names = nets(d);
    // A visible diagonal can still project onto a masked span after snapping.
    if (hidden(wireGaps(d, names, points, target), junction)) {
      return { ...m, notice: "Choose a point farther from the other junction." };
    }
    let branched = split(d, target, index, junction, id, nextId(d, "W"));
    // Explicit Junction at a crossing joins all segments there. Merely
    // moving things across one another never changes electrical topology.
    for (const other of hit ? d.wires : []) {
      if (other === wire) continue;
      const line = visiblePath(d, other);
      const segment = line.findIndex((start, i) => {
        const end = line[i + 1];
        if (!end) return false;
        const u = minus(start, junction), v = minus(end, junction);
        return Math.abs(u.x * v.y - u.y * v.x) < 1e-8 && u.x * v.x + u.y * v.y <= 1e-8;
      });
      if (segment >= 0 && !hidden(wireGaps(d, names, line, other.id), junction)) {
        branched = split(branched, other.id, segment, junction, id, nextId(branched, "W"));
      }
    }
    return pending ? endpoint(m, id, branched) : commit(m, branched, id);
  }
  if (pending) {
    if (d.junctions.some(j => j.id === target)) return endpoint(m, target);
    if (target) return { ...m, notice: "Finish at a terminal circle, junction or wire." };
    return { ...m, pending: { ...pending, bends: [...pending.bends, at] } };
  }
  if (target) {
    // Negative segment indices identify existing bend handles.
    const draggable = !wire || index < 0;
    return { ...m, selected: target, tool: "select", drag: draggable ? drag : null };
  }
  if (tool === "select") return { ...m, drag, selected: "" };
  if (tool === "junction") {
    const id = nextId(d, "J");
    return commit(m, { ...d, junctions: [...d.junctions, { id, at }] }, id);
  }
  const part = newPart(d, tool, m.custom);
  return commit(m, { ...d, symbols: [...d.symbols, { at, part, turn: 0 }] }, part.id);
}

function shifted(d: Drawing, id: string, index: number, delta: Point): Drawing {
  return {
    symbols: d.symbols.map(s => s.part.id === id ? { ...s, at: plus(s.at, delta) } : s),
    junctions: d.junctions.map(j => j.id === id ? { ...j, at: plus(j.at, delta) } : j),
    wires: d.wires.map(w => w.id === id ? {
      ...w, bends: w.bends.map((p, i) => index === -i - 1 ? plus(p, delta) : p),
    } : w),
  };
}

// A gesture can produce many frames, but only one undo step.
export function preview(m: Sketch) {
  const { drawing, offset, drag } = m;
  if (!drag) return { drawing, offset };
  const delta = minus(drag.position, drag.start);
  if (!drag.id) return { drawing, offset: plus(offset, delta) };
  const step = { x: snap(delta.x / m.zoom), y: snap(delta.y / m.zoom) };
  return { drawing: step.x || step.y ? shifted(drawing, drag.id, drag.index, step) : drawing, offset };
}

function change(m: Sketch, msg: Action): Sketch {
  const { drawing: d, selected, past, future } = m;
  const symbol = d.symbols.find(s => s.part.id === selected);
  const idle = { ...m, drag: null, pending: null, tool: "select" as const, custom: null, meter: { ...m.meter, picking: "" as const } };
  switch (msg._tag) {
    case "Meter": return { ...idle, meter: msg.meter };
    case "Overlay": return { ...m, [msg.layer]: !m[msg.layer] };
    case "Files": return { ...m, filing: msg.open };
    case "SignalLimit": return { ...m, notice: "Reduce the amplitude or offset to keep both peaks within ±1000 V." };
    case "Imported": return {
      ...start(msg.drawing), copy: m.copy, requires: msg.requires, stored: msg.stored,
    };
    case "Saved": return {
      ...m, saved: msg.result === "saved", conflict: msg.result === "conflict",
      stored: msg.result === "saved" ? msg.text : m.stored,
    };
    case "View": return m;
    case "PlaceChip": return { ...idle, selected: "", tool: "ic", filing: false, custom: msg.chip };
    case "Tool": return { ...idle, tool: msg.tool, selected: "" };
    case "Locate": case "Select": return { ...idle, selected: msg.id };
    case "Reveal": {
      const item = d.symbols.find(s => s.part.id === msg.id);
      if (!item) return m;
      const pins = sides(item.part).map(side => terminal(item, side));
      // Leave room for the title beyond the outermost IC pin and its incoming wires.
      const span = (axis: "x" | "y") => 2 * Math.max(60, ...pins.map(p => Math.abs(p[axis] - item.at[axis]))) + 128;
      const zoom = Math.min(Math.max(1, m.zoom), msg.size.x / span("x"), msg.size.y / span("y"));
      return { ...idle, selected: msg.id, zoom, minimumZoom: Math.min(m.minimumZoom, zoom),
        offset: { x: msg.size.x / 2 - item.at.x * zoom, y: msg.top + msg.size.y / 2 - item.at.y * zoom } };
    }
    case "Cancel": return { ...idle, selected: "" };
    case "Endpoint": return m.meter.picking ? { ...idle, meter: clip(m.meter, msg.id) } : endpoint(m, msg.id);
    case "Down": {
      if (!m.meter.picking) return press(m, msg);
      return d.wires.some(w => w.id === msg.target) || d.junctions.some(j => j.id === msg.target)
        ? { ...idle, meter: clip(m.meter, msg.target) } : m;
    }
    case "Motion": return { ...m, cursor: grid(m, msg.point), drag: m.drag && { ...m.drag, position: msg.point } };
    case "Up": {
      if (!m.drag) return m;
      const next = preview({ ...m, drag: { ...m.drag, position: msg.point } });
      return next.drawing === d ? { ...m, drag: null, offset: next.offset } : commit(m, next.drawing, selected);
    }
    case "Undo": {
      if (m.pending) return { ...m, pending: m.pending.bends.length ? { ...m.pending, bends: m.pending.bends.slice(0, -1) } : null };
      return past.length ? {
        ...idle, drawing: past.at(-1)!, past: past.slice(0, -1), future: [d, ...future], selected: "",
      } : idle;
    }
    case "Redo": return future.length ? {
      ...idle, drawing: future[0]!, past: [...past, d], future: future.slice(1), selected: "",
    } : idle;
    case "Delete": return selected ? commit(m, remove(d, selected), "") : idle;
    case "Clear": return commit({ ...m, meter: idleMeter() }, blank(), "");
    case "Load": {
      try { return commit({ ...m, meter: idleMeter() }, checkDrawing(msg.drawing), ""); }
      catch { return { ...m, notice: "Invalid schematic. Check component IDs and wire endpoints." }; }
    }
    case "Rotate": case "SetValue": case "Toggle": case "Configure": {
      if (!symbol) return m;
      const p = symbol.part;
      let part = p;
      if (msg._tag === "Configure" && canConfigure(p, msg.part)) part = msg.part;
      let turn = symbol.turn;
      if (msg._tag === "Rotate") turn = (turn + 1) % 4;
      if (msg._tag === "Toggle" && p.kind === "switch") part = { ...p, closed: !p.closed };
      if (msg._tag === "SetValue") {
        if (msg.value <= 0 && p.kind !== "source") return { ...m, notice: "Enter a positive value." };
        if (p.kind === "resistor") part = { ...p, ohms: msg.value };
        if (p.kind === "source") part = { ...p, volts: msg.value };
        if (p.kind === "led") part = { ...p, drop: msg.value };
      }
      return commit(m, { ...d, symbols: d.symbols.map(s => s === symbol ? { ...s, part, turn } : s) }, selected);
    }
    case "Nudge": return symbol || d.junctions.some(j => j.id === selected)
      ? commit(m, shifted(d, selected, 0, msg.delta), selected)
      : { ...m, offset: minus(m.offset, msg.delta) };
    case "Pan": return { ...m, offset: plus(m.offset, msg.delta) };
    case "Zoom": {
      // Fit can go below the manual minimum on a large board copy.
      const zoom = Math.max(m.minimumZoom, Math.min(3, m.zoom + msg.delta));
      if (zoom === m.zoom) return m;
      const diff = minus(msg.center, m.offset);
      return { ...m, zoom, offset: minus(msg.center, { x: diff.x * zoom / m.zoom, y: diff.y * zoom / m.zoom }) };
    }
    case "Fit": {
      const points = [...d.symbols.flatMap(s => s.part.kind === "ic"
        ? sides(s.part).map(pin => terminal(s, pin)) : [s.at]), ...d.junctions.map(j => j.at), ...d.wires.flatMap(w => w.bends)];
      if (!points.length) return { ...m, zoom: 1, minimumZoom: 0.25, offset: { x: 0, y: 0 } };
      const xs = points.map(p => p.x), ys = points.map(p => p.y);
      const l = Math.min(...xs), r = Math.max(...xs), t = Math.min(...ys), b = Math.max(...ys);
      const zoom = Math.min(1.5, msg.size.x / (r - l + 200), msg.size.y / (b - t + 200));
      return { ...m, zoom, minimumZoom: Math.min(0.25, zoom),
        offset: { x: (msg.size.x - (l + r) * zoom) / 2, y: msg.top + (msg.size.y - (t + b) * zoom) / 2 } };
    }
  }
}

export function updateSketch(model: Sketch, action: Action): Sketch {
  return change(action._tag === "Motion" || action._tag === "Up" ? model : { ...model, notice: "" }, action);
}
