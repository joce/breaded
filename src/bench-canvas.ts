import type { Html } from "effect/ui/html";
import {
  type Bench, type Color, type Jumper, type Mounted, analyzeBench, holePosition, localHole, occupiedHoles,
} from "./bench.js";
import { pinsOf } from "./circuit.js";
import { computerRun, isComputer, maxSteps } from "./computer.js";
import { probes } from "./multimeter.js";
import { microfarads } from "./symbols.js";
import { boardFace, componentBody, dipBody } from "./bench-art.js";
import type { Point } from "./drawing.js";
import { Act, type Workbench, previewBench, route } from "./workbench.js";

type H = Html.H<Act>;
export type Analysis = ReturnType<typeof analyzeBench> & {
  computer?: ReturnType<typeof computerRun> | string;
};

// Workbench edits replace the immutable bench. Moving across the 4,800
// sockets or seeking another instruction can reuse the exact same run.
const cache = new WeakMap<Bench, Analysis>();
export function boardAnalysis({ bench, instruction }: Workbench): Analysis {
  let result = cache.get(bench);
  if (!result) {
    result = analyzeBench(bench);
    if (isComputer(result.circuit)) {
      try { result.computer = computerRun(result.circuit, maxSteps); }
      catch (error) { result.computer = error instanceof Error ? error.message : "Check computer wiring."; }
    }
    cache.set(bench, result);
  }
  const run = result.computer;
  if (!run || typeof run === "string") return result;
  const logic = run.samples[Math.min(instruction, run.samples.length - 1)]!;
  return { ...result, report: { ...result.report, logic } };
}
export const colors: Record<Color, string> = {
  red: "#cc3835", blue: "#266ac5", green: "#168256", yellow: "#ebad16", black: "#313c45", violet: "#8856b6",
};
const capture = { capturePointer: true };
const translate = (p: Point) => "translate(" + p.x + " " + p.y + ")";
const drag = (id = "", index = -1) => ({ x, y, button }: Html.PointerPayload) =>
  button === 0 ? Act.Drag({ id, index, at: { x, y } }) : undefined;
const hover = (m: Workbench, name: string) => ({ x, y }: Html.PointerPayload) =>
  m.drag ? undefined : Act.Motion({ point: { x, y }, hover: name });

function socket(h: H, m: Workbench, address: string, onNet: boolean, occupied: boolean) {
  const { x, y } = localHole(address);
  const active = address === m.first || address === (m.hover || m.contact);
  const pick = Act.Hole({ address });
  return h.g.attrs({
    class: "socket" + (active ? " chosen" : onNet ? " linked" : ""),
    transform: "translate(" + x + " " + y + ")", role: "button", "aria-label": "Hole " + address,
  })
    .on("pointerenter", hover(m, address)).on("pointerleave", hover(m, ""))
    .on("pointerdown", e => m.tool === "pan" ? drag()(e) : e.button === 0 ? pick : undefined, capture)
    .children(
      h.rect.attrs({ x: "-9.9", y: "-9.9", width: "19.8", height: "19.8", fill: "transparent" }),
      h.rect.class("socket-rim").attrs({ x: "-5.8", y: "-5.8", width: "11.6", height: "11.6", rx: "3" }),
      h.rect.attrs({ x: "-3.4", y: "-3.4", width: "6.8", height: "6.8", rx: "1.6", fill: occupied ? "#967045" : "#4c504e" }),
    );
}

function component(h: H, m: Workbench, bench: Bench, item: Mounted, report: Analysis["report"], linked: (address: string) => boolean) {
  const { part } = item;
  const selected = part.id === m.selected;
  const a = holePosition(bench, item.a), b = holePosition(bench, item.b);
  const x = b.x - a.x, y = b.y - a.y;
  const center = { x: a.x + x / 2, y: a.y + y / 2 };
  const pick = Act.Pick({ id: part.id });
  const group = h.g.class("mounted").attrs({
    transform: translate(center), role: "button", "aria-label": "Select " + part.id, tabindex: "0",
  }).on("pointerdown", () => pick).on("keydown", e => e.key === "Enter" ? pick : undefined);
  if (part.kind === "ic") {
    const contacts = occupiedHoles(item);
    // The long edge follows pins 1 and 2, not the diagonal between anchors.
    const second = holePosition(bench, contacts[1]!);
    const angle = Math.atan2(second.y - a.y, second.x - a.x) * 180 / Math.PI;
    return group.children(dipBody(h, part, angle, selected,
      i => linked(contacts[i]!), i => hover(m, contacts[i] ?? ""), report.logic?.displays?.[part.id]?.lit));
  }
  const lit = (report.measurements?.amps[part.id] ?? 0) > 1e-9;
  const length = Math.hypot(x, y), angle = Math.atan2(y, x) * 180 / Math.PI;
  const label = part.id + (part.kind === "resistor" ? " " + part.ohms + "Ω" :
    part.kind === "capacitor" ? " " + microfarads(part.farads) + "µF" :
    part.kind === "inductor" ? " " + Number((part.henries * 1000).toPrecision(12)) + "mH" :
    part.kind === "source" && part.generator ? " " + part.generator.hz + "Hz" :
    (part.kind === "diode" || part.kind === "npn") && part.damaged ? " damaged" :
    part.kind === "source" ? " " + part.volts + "V" : "");
  const vertical = Math.abs(y) > Math.abs(x);
  // Consecutive vertical resistors leave no space beside their bodies.
  // Keep the value in the inspector and identify each one at its lead.
  const bank = part.kind === "resistor" && x === 0 && bench.parts.some(other => {
    if (other === item || other.part.kind !== "resistor") return false;
    const start = holePosition(bench, other.a);
    return Math.abs(start.x - a.x) === 20 && start.y === a.y;
  });
  const labelAt = { x: vertical ? Math.min(label.length * 4 + 17, 54) : 0,
    y: vertical ? 4 : part.kind === "npn" && x > 0 ? 17 : -17 };
  return group.children(
    h.g.attr("transform", "rotate(" + angle + ")").children(componentBody(h, part, length, angle, lit, selected)),
    h.svgText.class("part-tag").attr("transform", translate(bank ? { x: 0, y: -length / 2 - 3 } : labelAt))
      .children(bank ? part.id : label),
  );
}

function jumper(h: H, b: Bench, wire: Jumper, linked: boolean) {
  const path = route(b, wire);
  const points = path.map(p => p.x + "," + p.y).join(" ");
  const pick = Act.Pick({ id: wire.id });
  const line = (stroke: string, width: number) =>
    h.polyline.attrs({ points, "stroke-width": String(width), stroke });
  return h.g.class("jumper").attrs({
    role: "button", "aria-label": "Select " + wire.id, tabindex: "0",
    fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round",
  }).on("pointerdown", () => pick).on("keydown", e => e.key === "Enter" ? pick : undefined).children(
    line("transparent", 12),
    line(linked ? "#feae32" : "#1d29284a", linked ? 11 : 8),
    line(colors[wire.color], 6),
    line("#ffffff55", 1.4).attr("transform", "translate(-0.6 -1)"),
    ...[path[0]!, path.at(-1)!].map(at => h.circle.attrs({
      r: "4.5", fill: colors[wire.color], stroke: "#263630", "stroke-width": "1.5", transform: translate(at),
    })),
  );
}

export function workSurface(h: H, m: Workbench) {
  const { bench: b, offset } = previewBench(m);
  const analysis = boardAnalysis(m);
  const { holes, report } = analysis;
  const selected = b.jumpers.find(w => w.id === m.selected);
  const probing = m.hover || m.contact || selected?.from || "";
  const net = holes[probing];
  const linked = (address: string) => holes[address] === net;
  const contacts = Object.keys(holes);
  const occupied = new Set([...b.parts.flatMap(occupiedHoles), ...b.jumpers.flatMap(w => [w.from, w.to])]);
  const placing = m.tool !== "select" && m.tool !== "pan";
  const pending = m.first && m.hover ? [holePosition(b, m.first), holePosition(b, m.hover)] : [];
  const canvas = h.svg.id("paper").attrs({
    class: "work-surface" + (placing || m.meter.picking ? " routing" : m.tool === "pan" ? " panning" : ""),
    tabindex: "0", "aria-label": "Breadboard workbench",
  }).on("pointerdown", drag(), capture)
    .on("pointermove", ({ x, y }) => m.drag ? Act.Motion({ point: { x, y }, hover: "" }) : undefined)
    .on("pointerup", ({ x, y }) => m.drag ? Act.Up({ point: { x, y } }) : undefined)
    .on("pointercancel", Act.Cancel())
    .children(
      h.g.attr("transform", translate(offset) + " scale(" + m.zoom + ")").children(
        ...b.boards.map(board => h.g.attr("transform", translate(board.at) + " rotate(" + 90 * board.turn + ")").children(
          h.g.class("board-face").attrs({ role: "button", "aria-label": "Move " + board.id })
            .on("pointerdown", drag(board.id), capture)
            .children(boardFace(h, board.id, board.split, board.id === m.selected)),
          ...contacts.filter(id => id.startsWith(board.id + "."))
            .map(id => socket(h, m, id, linked(id), occupied.has(id))),
        )),
        h.g.attr("pointer-events", m.tool === "select" && !m.meter.picking ? "auto" : "none").children(
          ...b.jumpers.map(w => jumper(h, b, w, linked(w.from))),
          ...b.parts.map(p => component(h, m, b, p, report, linked)),
          ...(selected ? route(b, selected).slice(1, -1).map((p, index) =>
            h.rect.class("bend").attrs({
              transform: translate(p), x: "-6", y: "-6", width: "12", height: "12", rx: "2",
              role: "button", "aria-label": "Bend " + selected.id + " " + (index + 1),
            }).on("pointerdown", drag(selected.id, index), capture)) : []),
        ),
        probes(h, m.meter, id => {
          const [owner] = id.split(".");
          const item = b.parts.find(p => p.part.id === owner);
          const address = item ? occupiedHoles(item)[pinsOf(item.part).indexOf(id)] : id;
          return address && Object.hasOwn(holes, address) ? holePosition(b, address) : undefined;
        }),
        pending.length ? h.polyline.class("rubber").attr("points", pending.map(p => p.x + "," + p.y).join(" ")) : null,
      ),
    );
  return { canvas, analysis, probing };
}
