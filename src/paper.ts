import type { Html } from "effect/ui/html";
import { probes } from "./multimeter.js";
import { inspect, pinsOf, sides } from "./circuit.js";
import { type Drawing, type Point, compileDrawing, nets, path, position, terminal } from "./drawing.js";
import { Action, type Sketch, newPart, preview } from "./sketch.js";
import { symbolGlyph } from "./symbols.js";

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

function wires(h: H, m: Sketch, d: Drawing, names: Readonly<Record<string, string>>) {
  const active = names[m.selected];
  return d.wires.map(w => {
    const line = path(d, w);
    return h.g.class("wirepath" + (active === names[w.id] ? " active" : "")).children(
      // The underlay makes insulated crossings distinct from junction dots.
      h.polyline.attrs({ points: points(line), stroke: "#eff3ef", "stroke-width": "10" }),
      h.polyline.class("copper").attr("points", points(line)),
      ...line.slice(1).map((p, i) =>
        h.line.attrs({
          x1: String(line[i]!.x), y1: String(line[i]!.y), x2: String(p.x), y2: String(p.y),
          stroke: "transparent", "stroke-width": "14",
        }).on("pointerdown", onPress(w.id, i), capture)),
      ...(m.selected === w.id ? w.bends.map((p, i) =>
        h.rect.class("bend").attrs({ x: "-5", y: "-5", width: "10", height: "10", transform: translate(p) })
          .on("pointerdown", onPress(w.id, -i - 1), capture)) : []),
    );
  });
}

export function paper(h: H, m: Sketch) {
  const { drawing: d, offset } = preview(m);
  const circuit = compileDrawing(d);
  const report = inspect(circuit);
  const names = nets(d);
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
        ...wires(h, m, d, names),
        ...d.junctions.map(node =>
          h.circle.class("joint" + (active(node.id) || m.selected === node.id ? " active" : ""))
            .attrs({ transform: translate(node.at), r: "7", tabindex: "0", role: "button", "aria-label": "Junction " + node.id })
            .on("pointerdown", onPress(node.id), capture)
            .on("keydown", ({ key }) => key === "Enter" ? Action.Endpoint({ id: node.id }) : undefined)),
        ...d.symbols.map(({ at, part, turn }) =>
          h.g.class("component").attrs({
            transform: translate(at), tabindex: "0", role: "button", "aria-label": "Select " + part.id,
          }).on("pointerdown", onPress(part.id), capture)
            .on("keydown", ({ key }) => key === "Enter" || key === " " ? Action.Select({ id: part.id }) : undefined)
            .children(symbolGlyph(h, part, turn, (report.measurements?.amps[part.id] ?? 0) > 1e-9,
              m.selected === part.id, report.logic?.displays?.[part.id]?.lit))),
        ...d.symbols.flatMap(symbol => sides(symbol.part).map(side => {
          const id = symbol.part.id + "." + side;
          return pin(h, m, id, terminal(symbol, side), !!names[id], active(id));
        })),
        probes(h, m.meter, id => {
          const wire = d.wires.find(w => w.id === id);
          if (wire) {
            const [a, b] = path(d, wire);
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
  return { canvas, circuit, report, names };
}
