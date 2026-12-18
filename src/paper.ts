import type { Html } from "effect/ui/html";
import { gapRadius, hits, wireGaps } from "./wire-gaps.js";
import { probes } from "./multimeter.js";
import { inspect, pinsOf, sides } from "./circuit.js";
import { type Drawing, type Point, compileDrawing, nets, visiblePath, position, terminal } from "./drawing.js";
import { Action, type Sketch, newPart, preview } from "./sketch.js";
import { symbolGlyph } from "./symbols.js";
import { wireReadings, type WireReading } from "./wire-readings.js";

type H = Html.H<Action>;
const translate = ({ x, y }: Point) => "translate(" + x + " " + y + ")";
const points = (line: readonly Point[]) => line.map(p => p.x + "," + p.y).join(" ");
const capture = { capturePointer: true };
const onPress = (id = "", index = 0) => ({ x, y, button }: Html.PointerPayload) =>
  button === 0 ? Action.Down({ target: id, point: { x, y }, index }) : undefined;

function pin(h: H, m: Sketch, id: string, point: Point, connected: boolean, active: boolean) {
  const message = Action.Endpoint({ id });
  return h.g.attrs({ role: "button", tabindex: "0", "aria-label": "Terminal " + id, transform: translate(point) })
    .class("terminal" + (active || m.pending?.from === id ? " active" : ""))
    .on("pointerdown", e => m.tool === "pan" ? onPress()(e) : e.button === 0 ? message : undefined, capture)
    .on("keydown", ({ key }) => key === "Enter" || key === " " ? message : undefined, { preventDefault: true })
    .children(
      h.circle.attrs({ r: "12", fill: "transparent" }),
      h.circle.class("contact").attrs({ r: "5.5", fill: connected ? "#13705a" : "white" }),
    );
}

function potential(volts: number, peak: number) {
  const strength = peak ? Math.abs(volts) / peak : 0;
  return "hsl(" + (volts < 0 ? 216 : 350) + " " + 78 * strength + "% " + (22 + 21 * strength) + "%)";
}

function flow(h: H, line: readonly Point[]) {
  // Place one stationary arrow on the longest run, clear of bends and pins.
  let length = 0;
  let transform = "";
  for (let i = 1; i < line.length; ++i) {
    const a = line[i - 1]!, b = line[i]!;
    const dx = b.x - a.x, dy = b.y - a.y;
    const distance = Math.hypot(dx, dy);
    if (distance <= length) continue;
    length = distance;
    transform = translate({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }) +
      " rotate(" + Math.atan2(dy, dx) * 180 / Math.PI + ")";
  }
  return h.g.attrs({ "pointer-events": "none", "aria-hidden": "true" }).children(
    h.polyline.class("flow-dots").attr("points", points(line)),
    length >= 24 ? h.path.class("flow-arrow").attrs({ d: "M-5 -6L6 0 -5 6Z", transform }) : null,
  );
}

// A junction belongs to its electrical net even if an unrelated segment
// runs directly through it. Leave a clear gap on that segment in all modes.
function clearance(h: H, d: Drawing, names: Readonly<Record<string, string>>, line: readonly Point[], index: number) {
  const holes = wireGaps(d, names, line, d.wires[index]!.id);
  if (!holes.length) return;
  const xs = line.map(p => p.x), ys = line.map(p => p.y);
  const x = Math.min(...xs) - 12, y = Math.min(...ys) - 12;
  const bounds = { x: String(x), y: String(y), width: String(Math.max(...xs) - x + 12), height: String(Math.max(...ys) - y + 12) };
  const id = "clearance-" + index;
  return {
    url: "url(#" + id + ")",
    holes,
    mask: h.mask.attrs({ id, maskUnits: "userSpaceOnUse", ...bounds }).children(
      h.rect.attrs({ ...bounds, fill: "white" }),
      ...holes.map(({ at }) => h.circle.attrs({ cx: String(at.x), cy: String(at.y), r: String(gapRadius), fill: "black" })),
    ),
  };
}

function wires(h: H, m: Sketch, d: Drawing, names: Readonly<Record<string, string>>, readings: readonly WireReading[]) {
  const active = names[m.selected];
  const peak = m.voltage ? readings.reduce((v, r) => Math.max(v, Math.abs(r.volts ?? 0)), 0) : 0;
  function paint(index: number) {
    const w = d.wires[index]!;
    const line = visiblePath(d, w);
    const { volts, amps } = readings[index] ?? { volts: null, amps: null };
    const tint = !m.voltage ? "" : volts === null ? " tinted unknown" : " tinted";
    const gap = clearance(h, d, names, line, index);
    const insulation = h.polyline.class("insulation").attrs({ points: points(line), stroke: "#eff3ef", "stroke-width": "10" });
    const underlay = gap ? h.g.attr("mask", gap.url).children(insulation) : insulation;
    const strokes = [
      h.polyline.class("copper").attrs({ points: points(line),
        stroke: !m.voltage ? "#146c57" : volts === null ? "#79877e" : potential(volts, peak) }),
      m.current && amps ? flow(h, amps < 0 ? line.toReversed() : line) : null,
    ];
    const wire = h.g.children(
      ...(gap ? [h.g.attr("mask", gap.url).children(...strokes)] : strokes),
      ...hits(line, gap?.holes).map(({ a, b, index: i }) =>
        h.line.attrs({
          x1: String(a.x), y1: String(a.y), x2: String(b.x), y2: String(b.y),
          stroke: "transparent", "stroke-width": "14", "stroke-linecap": gap ? "butt" : "round",
        }).on("pointerdown", onPress(w.id, i), capture)),
      ...(m.selected === w.id ? w.bends.map((p, i) =>
        h.rect.class("bend").attrs({ x: "-5", y: "-5", width: "10", height: "10", transform: translate(p) })
          .on("pointerdown", onPress(w.id, -i - 1), capture)) : []),
    );
    return { mask: gap?.mask ?? null, underlay, wire, tint };
  }
  // Paint a whole net's insulation before its conductors. Otherwise a
  // coincident segment can punch a gap in a branch leaving the same pin.
  const groups = new Map<string, ReturnType<typeof paint>[]>();
  for (const [index, w] of d.wires.entries()) {
    const net = names[w.id]!;
    if (!groups.has(net)) groups.set(net, []);
    groups.get(net)!.push(paint(index));
  }
  return Array.from(groups, ([net, group]) => {
    const style = "wirepath" + group[0]!.tint + (active === net ? " active" : "");
    return h.g.class(style).children(...group.map(w => w.mask), ...group.map(w => w.underlay), ...group.map(w => w.wire));
  });
}

export function paper(h: H, m: Sketch) {
  const { drawing: d, offset } = preview(m);
  const circuit = compileDrawing(d);
  const report = inspect(circuit);
  const names = nets(d);
  const readings = m.current || m.voltage || d.wires.some(w => w.id === m.selected)
    ? wireReadings(d, report, names) : [];
  const { tool, pending, cursor } = m;
  const placing = tool !== "select" && tool !== "pan" && tool !== "junction";
  const track = placing || !!pending || m.drag !== null;
  const active = (id: string) => names[id] !== undefined && names[id] === names[m.selected];
  const canvas = h.svg.id("paper").attrs({
    "aria-label": "Schematic drawing", tabindex: "0",
    class: pending || m.meter.picking || placing || tool === "junction" ? "routing" : tool === "pan" ? "panning" : "",
  })
    .on("pointerdown", onPress(), capture)
    .on("pointermove", ({ x, y }) => track ? Action.Motion({ point: { x, y } }) : undefined)
    .on("pointerup", ({ x, y }) => m.drag ? Action.Up({ point: { x, y } }) : undefined)
    .on("pointercancel", Action.Cancel())
    .children(
      h.defs.children(
        h.pattern.attrs({
          id: "grid", width: String(20 * m.zoom), height: String(20 * m.zoom),
          patternUnits: "userSpaceOnUse", x: String(offset.x - 2), y: String(offset.y - 2),
        }).children(h.circle.attrs({ cx: "2", cy: "2", r: "1", fill: "#bfcec6" })),
      ),
      h.rect.attrs({ width: "100%", height: "100%", fill: "url(#grid)" }),
      h.g.attr("transform", translate(offset) + " scale(" + m.zoom + ")").children(
        // Keep the terminal group mounted when wiring inserts paths or joints.
        h.g.children(...wires(h, m, d, names, readings)),
        h.g.children(...d.junctions.map(node =>
          h.circle.class("joint" + (active(node.id) || m.selected === node.id ? " active" : ""))
            .attrs({ transform: translate(node.at), r: "7", tabindex: "0", role: "button", "aria-label": "Junction " + node.id })
            .on("pointerdown", onPress(node.id), capture)
            .on("keydown", ({ key }) => key === "Enter" ? Action.Endpoint({ id: node.id }) : undefined))),
        h.g.children(...d.symbols.map(({ at, part, turn }) =>
          h.g.class("component").attrs({
            transform: translate(at), tabindex: "0", role: "button", "aria-label": "Select " + part.id,
          }).on("pointerdown", onPress(part.id), capture)
            .on("keydown", ({ key }) => key === "Enter" || key === " " ? Action.Select({ id: part.id }) : undefined)
            .children(symbolGlyph(h, part, turn, (report.measurements?.amps[part.id] ?? 0) > 1e-9,
              m.selected === part.id, report.logic?.displays?.[part.id]?.lit)))),
        h.g.children(...d.symbols.flatMap(symbol => sides(symbol.part).map(side => {
          const id = symbol.part.id + "." + side;
          return pin(h, m, id, terminal(symbol, side), !!names[id], active(id));
        }))),
        probes(h, m.meter, id => {
          const wire = d.wires.find(w => w.id === id);
          if (wire) {
            const [a, b] = visiblePath(d, wire);
            return { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 };
          }
          return d.junctions.find(j => j.id === id)?.at ??
            (d.symbols.some(s => pinsOf(s.part).includes(id)) ? position(d, id) : undefined);
        }),
        pending ? h.polyline.class("rubber").attr("points", points([position(d, pending.from), ...pending.bends, cursor])) : null,
        placing ? h.g.attrs({ transform: translate(cursor), opacity: "0.55", "pointer-events": "none" })
          .children(symbolGlyph(h, newPart(d, tool, m.custom), 0, false, false)) : null,
      ),
    );
  return { canvas, circuit, report, names, readings };
}
