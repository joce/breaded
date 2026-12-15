import type { Html } from "effect/ui/html";
import { baseHole, holePosition, occupiedHoles, type Color } from "./bench.js";
import { guide, letters } from "./letters.js";
import { Analyzer, pinout } from "./logic-panel.js";
import { partNumber } from "./packages.js";
import { sides } from "./circuit.js";
import { type Analysis, colors } from "./bench-canvas.js";
import { format, instruments, troubleshooting } from "./multimeter.js";
import { settings } from "./inspector.js";
import { Act, type Workbench } from "./workbench.js";
import { Scope } from "./scope.js";
import { Sweep, canSweep } from "./ac-panel.js";
import { readBoard } from "./portable.js";
import nand from "../examples/nand-board.breaded.json?raw";
import timer from "../examples/timer-board.breaded.json?raw";
import count from "../examples/count-board.breaded.json?raw";
import clock from "../examples/clock-board.breaded.json?raw";
import bus from "../examples/bus-board.breaded.json?raw";
import memory from "../examples/memory-board.breaded.json?raw";
import computer from "../examples/computer-board.breaded.json?raw";
import lettersBoard from "../examples/letters-board.breaded.json?raw";
import resonance from "../examples/ac-rlc-board.breaded.json?raw";
import { computerPanel } from "./computer-panel.js";
import { clockPanel } from "./clock-panel.js";

const examples = [
  ["Count to nine", count], ["555 clock & single step", timer], ["74LS00 NAND indicator", nand],
  ["24-hour clock", clock],
  ["8-bit register and bus", bus],
  ["Copy a byte into RAM", memory],
  ["8-bit computer", computer],
  ["Spell TRY with segments", lettersBoard],
  ["RLC resonance", resonance],
] as const;

type H = Html.H<Act>;
const names = { led: "LED", resistor: "Resistor", source: "Supply", switch: "Switch", capacitor: "Capacitor", inductor: "Inductor",
  diode: "Diode", npn: "NPN transistor", ic: "74LS00" };

export function benchHint(m: Workbench) {
  if (m.meter.picking) return "Click a hole for the " + m.meter.picking + " lead. Esc cancels.";
  if (!m.bench.boards.length) return "Add a breadboard to begin.";
  if (m.tool === "pan") return "Drag to pan. Press Esc to resume " + m.resume + ".";
  if (m.tool === "ic") return (typeof m.custom === "string" ? m.custom : m.custom?.id ?? "74LS00") +
    " · Place pin 1 at the center gap. Use row e toward higher column numbers or f toward lower ones.";
  if (m.tool === "move") return "Choose a new hole for " + m.selected +
    (m.bench.parts.some(p => p.part.id === m.selected && p.part.kind === "ic") ? ".1." : ".a.") + " The remaining leads move with it.";
  if (m.tool === "from" || m.tool === "to") return "Choose a free hole for this end of " + m.selected + ".";
  if (m.tool === "select") {
    if (m.bench.jumpers.some(w => w.id === m.selected)) return "Drag a square to reroute the jumper.";
    if (m.meter.open) return "Choose Red or Black on the multimeter, then click a hole.";
    return "Point to a hole to trace its connections. Click to hold the reading.";
  }
  if (m.tool === "jumper") return m.first ? "From " + m.first + " · Choose the other end." : "Choose a free hole for the first end.";
  if (m.tool === "npn") return m.first ? "Choose the emitter two holes across. The base goes in the middle."
    : "Place the collector first. Use three neighboring columns for collector, base and emitter.";
  const pin = m.tool === "source" ? (m.first ? "negative (−)" : "positive (+)")
    : m.tool === "led" || m.tool === "diode" ? (m.first ? "cathode (−)" : "anode (+)") : m.first ? "second" : "first";
  const spacing = m.first && (m.tool === "led" || m.tool === "switch") ? " Leave one hole between leads." : "";
  return names[m.tool] + " · Click the " + pin + " lead position." + spacing;
}

function swatches(h: H, current: Color) {
  return h.div.class("swatches").children(...(Object.keys(colors) as Color[]).map(color =>
    h.button.attrs({ "aria-pressed": current === color ? "true" : "false", "aria-label": "Use " + color, title: color })
      .on("click", Act.Color({ color })).children(h.span.attr("style", "background:" + colors[color]))));
}

function meter(h: H, m: Workbench, { report, holes, pins }: Analysis, probing: string) {
  const { measurements: reading } = report;
  const source = m.bench.parts.find(p => p.part.kind === "source")?.part;
  const part = m.bench.parts.find(p => p.part.id === m.selected)?.part ?? source;
  const reference = source ? "Relative to " + source.id + ".b" : "No supply";
  const volts = (net: string) => {
    const v = reading?.volts[net];
    if (v === undefined && Object.keys(pins).some(p => pins[p] === net && report.logic?.pins[p] === "X")) return "Unknown";
    return v !== undefined ? format(v) + " V" : reading ? "Floating" : "—";
  };
  if (probing && holes[probing]) {
    const net = holes[probing];
    const onNet = (entry: [string, string]) => entry[1] === net;
    const connected = Object.entries(pins).filter(onNet).map(([pin]) => pin);
    const contacts = Object.entries(holes).filter(onNet).map(([id]) => id);
    return h.section.class("meter").children(
      "Voltage at " + probing, h.output.children(volts(net)), h.small.children(reference),
      h.div.class("net-pins").children(connected.join(" · ") || "No leads on this net"),
      h.details.children(
        h.summary.children(contacts.length + " connected holes"),
        h.p.children(contacts.join(" · ")),
      ),
    );
  }
  if (!part) return null;
  if (part.kind === "ic") return pinout(h, part, report, occupiedHoles(m.bench.parts.find(p => p.part.id === part.id)!));
  const current = reading?.amps[part.id];
  const supply = part.kind === "source";
  return h.section.class("meter").children(
    supply ? "Current out of " + part.id + ".a" : part.kind === "npn" ? "Collector current · " + part.id : "Current through " + part.id + " · a → b",
    h.output.children(current === undefined ? "—" : format(current * (supply ? -1000 : 1000)), h.small.children(" mA")),
    ...sides(part).map(side => {
      const pin = part.id + "." + side;
      return h.div.class("row").children(h.span.children(pin), h.strong.children(volts(pins[pin]!)));
    }),
    h.small.children(reference),
  );
}

export function benchPanel(h: H, m: Workbench, analysis: Analysis, probing: string) {
  const { bench: b, selected } = m;
  const { report } = analysis;
  const board = b.boards.find(board => board.id === selected);
  const mounted = b.parts.find(p => p.part.id === selected);
  const wire = b.jumpers.find(w => w.id === selected);
  const option = (id: string, title: string) => h.option.attr("value", id).children(id + " · " + title);
  const button = (name: string, act: Act) => h.button.on("click", act).children(name);
  const note = (message: string) => h.p.class("wiring-note").attr("role", "status").children(message);
  const placing = m.tool !== "select" && m.tool !== "pan";
  return h.aside.class("inspector bench-panel").children(
    letters(h, report, id => {
      const item = b.parts.find(p => p.part.id === id)!;
      const a = holePosition(b, item.a), end = holePosition(b, item.b);
      return { x: a.x + end.x, y: a.y + end.y };
    }),
    computerPanel(h, m, analysis),
    clockPanel(h, m, analysis.circuit, report),
    instruments(h, analysis.circuit, report, analysis.holes, m.meter, selected, meter => Act.Meter({ meter })),
    analysis.circuit.parts.some(p => p.kind === "ic")
      ? Analyzer(h, { props: { circuit: analysis.circuit }, onEmit: event => Act.Files({ open: event.open }) })
      : analysis.circuit.parts.some(p => p.kind === "capacitor" || p.kind === "inductor" || p.kind === "diode" || p.kind === "npn" || (p.kind === "source" && p.generator))
      ? Scope(h, { props: { circuit: analysis.circuit }, onEmit: event => Act.Files({ open: event.open }) }) : null,
    canSweep(analysis.circuit) ? Sweep(h, { props: { circuit: analysis.circuit }, onEmit: event => Act.Files({ open: event.open }) }) : null,
    h.details.class("examples").children(h.summary.children("Example boards"),
      h.form.on("submit", ({ fields }) => {
        const item = examples[Number(fields.example)];
        if (item) return Act.Load({ bench: readBoard(JSON.parse(item[1])).data });
      }).children(
        h.select.attrs({ name: "example", "aria-label": "Example board" }).children(
          ...examples.map(([name], index) => h.option.attr("value", String(index)).children(name))),
        b.boards.length ? h.p.children("This replaces your boards. Undo restores them.") : null,
        h.button.attr("type", "submit").children(b.boards.length ? "Replace with example" : "Load example"),
      ),
    ),
    h.details.class("first-loop").children(
      h.summary.children("Build First light"),
      h.ol.children(
        h.li.children("Add a board. Choose Supply and click top+5, then top−2."),
        h.li.children("Place a switch at g7 and g9, a resistor at c9 and c17 and an LED at g23 and g25, in that order."),
        h.li.children("Add five jumpers. Connect top+7 to i7, f9 to d9, e17 to h17, i17 to i23 and j25 to top−25."),
        h.li.children("Select D1. Expect 9.09 mA. Remove the last jumper, check for zero current and choose Undo."),
      ),
    ),
    m.notice || !m.saved ? note(m.notice || (m.conflict ? "A newer board is saved. Export your edits before reloading."
      : "Your work is unsaved. Keep this tab open.")) : null,
    b.boards.length ? h.select.attr("aria-label", "Inspect item").value(selected)
      .on("input", ({ value }) => Act.Pick({ id: value })).children(
        h.option.attr("value", "").children("Workbench overview"),
        ...b.boards.map(board => option(board.id, "Breadboard")),
        ...b.parts.map(({ part }) => option(part.id, part.kind === "ic" ? partNumber(part) : names[part.kind])),
        ...b.jumpers.map(w => option(w.id, w.from + " → " + w.to)),
      ) : null,
    placing ? h.div.class("place-hint").children(h.strong.children(benchHint(m)),
      m.first ? h.p.children("First lead at " + m.first) : null, button("Cancel", Act.Cancel())) : null,
    board ? h.div.children(
      h.p.children("400 contacts · " + (board.split ? "Rails split after column 15" : "Continuous rails")),
      h.div.class("edit-actions").children(button("Rotate 90°", Act.Rotate()), button(board.split ? "Join rails" : "Split rails", Act.Split())),
      h.p.children("Drag the frame to move the board. Deleting it also removes attached parts and wires."),
    ) : null,
    mounted ? h.div.children(
      mounted.part.kind === "ic" ? guide(h, mounted.part, report.logic?.displays?.[mounted.part.id]?.lit ?? "") : null,
      settings(h, mounted.part, analysis.circuit, Act.Toggle(), value => Act.Value({ value }), part => Act.Configure({ part }), Act.SignalLimit()),
      mounted.part.kind === "ic" ? null : h.p.children(mounted.part.kind === "npn"
        ? "Collector " + mounted.a + " · Base " + baseHole(mounted) + " · Emitter " + mounted.b
        : "a · " + mounted.a + "     b · " + mounted.b),
      h.div.class("edit-actions").children(button("Move", Act.Tool({ tool: "move" })),
        button(mounted.part.kind === "ic" ? "Rotate 180°" : "Rotate", Act.Rotate()),
        mounted.part.kind === "ic" ? null : button("Flip", Act.Flip())),
    ) : null,
    wire || m.tool === "jumper" ? swatches(h, wire?.color ?? m.color) : null,
    wire ? h.div.children(
      h.p.children("Click an endpoint below to move it."),
      h.div.class("edit-actions").children(button(wire.from, Act.Tool({ tool: "from" })), button(wire.to, Act.Tool({ tool: "to" }))),
      h.div.class("edit-actions").children(button("Add bend", Act.Bend()), button("Auto route", Act.ResetRoute())),
    ) : null,
    selected ? h.button.class("remove").on("click", Act.Delete()).children("Delete " + selected) : null,
    b.boards.length && !placing && !m.meter.open ? h.select.attr("aria-label", "Probe a hole").value(m.contact)
      .on("input", ({ value }) => Act.Hole({ address: value })).children(
        h.option.attr("value", "").children("Probe a hole…"),
        ...Object.keys(analysis.holes).map(id => h.option.attr("value", id).children(id)),
      ) : null,
    m.meter.open ? null : meter(h, m, analysis, probing),
    ...(b.parts.length ? troubleshooting(h, analysis.circuit, report, id => Act.Locate({ id })) : []),
    !b.parts.length && !placing ? h.p.children("Each column has two separate strips. The five holes a–e are joined, as are f–j. Use a jumper to cross the center gap.") : null,
    h.div.class("sketch-keys").children("R rotate · Delete remove · Esc cancel"),
  );
}
