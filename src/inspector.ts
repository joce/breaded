import type { Html } from "effect/ui/html";
import type { Device, Report } from "./circuit.js";
import { nets } from "./drawing.js";
import { Action, type Sketch } from "./sketch.js";

type H = Html.H<Action>;
const labels = { source: "DC supply", led: "LED", resistor: "Resistor", switch: "Switch" };

export function settings<M>(h: Html.H<M>, part: Device, toggle: M, set: (value: number) => M) {
  if (part.kind === "switch") {
    return h.div.class("row").children(
      h.strong.children(part.closed ? "Closed" : "Open"),
      h.button.class("primary").on("click", toggle).children(part.closed ? "Open switch" : "Close switch"),
    );
  }
  const [label, value] = part.kind === "source" ? ["Supply voltage (V)", part.volts] as const
    : part.kind === "led" ? ["Forward voltage (V)", part.drop] as const
    : ["Resistance (Ω)", part.ohms] as const;
  // Keep a draft through pointer movements. Remount on selection or committed value change.
  return h.form.key(part.id + ":" + value).on("submit", ({ fields }) => {
    if (!fields.setting?.trim()) return;
    const next = Number(fields.setting);
    return Number.isFinite(next) ? set(next) : undefined;
  }).children(
    h.label.attr("for", "setting").children(label),
    h.div.class("row").children(
      h.input.attrs({ id: "setting", name: "setting", type: "number", step: "any", value: String(value), required: "" }),
      h.button.class("primary").attr("type", "submit").children("Apply"),
    ),
  );
}

export function format(value: number) {
  const size = Math.abs(value);
  return size >= 10000 || (size > 0 && size < 0.01) ? value.toExponential(2) : value.toFixed(2);
}

function readings(h: H, m: Sketch, report: Report, part: Device | undefined) {
  const links = nets(m.drawing);
  const source = m.drawing.symbols.find(s => s.part.kind === "source")?.part;
  const voltage = (id: string) => {
    const net = links[id];
    if (!net) return "Unwired";
    const volts = report.measurements?.volts[net];
    if (volts !== undefined) return format(volts) + " V";
    return report.diagnostics.some(d => d.code === "Floating" && d.net === net) ? "Floating" : "—";
  };
  const device = m.selected ? part : source;
  if (!device) {
    if (!m.selected) return null;
    const pins = Object.keys(links).filter(key => key.includes(".") && links[key] === links[m.selected]);
    return h.section.class("meter").children(
      source ? "Net voltage relative to " + source.id + ".b" : "Net voltage", h.output.children(voltage(m.selected)),
      h.small.children(pins.length ? "Connected pins" : "No component pins connected"),
      h.div.class("net-pins").children(pins.join(" · ")),
    );
  }
  const { id, kind } = device;
  const amps = report.measurements?.amps[id];
  const pin = (suffix: string, name: string) => h.div.class("row").children(
    h.span.children(id + suffix + name), h.strong.children(voltage(id + suffix)),
  );
  return h.section.class("meter").children(
    kind === "source" ? "Current out of " + id + ".a" : "Current through " + id + " · a → b",
    h.output.children(amps === undefined ? "—" : format(amps * (kind === "source" ? -1000 : 1000)), h.small.children(" mA")),
    pin(".a", kind === "led" ? " · anode" : kind === "source" ? " · +" : ""),
    pin(".b", kind === "led" ? " · cathode" : kind === "source" ? " · −" : ""),
    source ? h.small.children("Voltages relative to " + source.id + ".b") : null,
  );
}

function guidance(h: H, m: Sketch, report: Report) {
  const note = (title: string, message: string) => h.div.class("wiring-note").attr("role", "status").children(
    h.strong.children(title), h.p.children(message),
  );
  const problems = report.diagnostics;
  const fault = problems.find(d => d.code === "Unsupported" || d.code === "SolverError");
  if (fault) return note("No reading", fault.message + (fault.message.startsWith("Short circuit")
    ? " Remove the bypass wire or put a resistor in the loop." : ""));
  if (problems.some(d => d.code === "MissingSupply")) return note("Missing supply", "Place a DC supply to power the circuit.");
  const open = problems.filter(d => d.code === "MissingPin");
  if (open.length) return note("Open circuit", "Connect each loose pin to another pin. Still open · " +
    open.slice(0, 6).map(d => d.pin).join(", ") + (open.length > 6 ? " and " + (open.length - 6) + " more." : "."));
  const high = problems.find(d => d.code === "Overcurrent");
  if (high) return note("Too much current", high.message + " Increase the series resistance.");
  const sw = m.drawing.symbols.find(s => s.part.kind === "switch" && !s.part.closed);
  if (sw) return note(sw.part.id + " is open", "Current cannot cross the gap. Select the switch to close it.");
  const floating = problems.find(d => d.code === "Floating");
  if (floating) return note("Floating connection", floating.message + " Check its path back to the supply.");
  const led = m.drawing.symbols.find(s => s.part.kind === "led")?.part;
  if (led?.kind === "led" && report.measurements?.amps[led.id] === 0) {
    const links = nets(m.drawing);
    const a = report.measurements.volts[links[led.id + ".a"]!];
    const b = report.measurements.volts[links[led.id + ".b"]!];
    if (a !== undefined && b !== undefined && a < b) {
      return note(led.id + " is reversed", "Swap the wires so the anode (a) is at a higher voltage than the cathode (b).");
    }
    return note(led.id + " is off", "This model needs more than " + led.drop + " V from a to b to turn on.");
  }
  return null;
}

export function inspector(h: H, m: Sketch, report: Report) {
  const { drawing, selected } = m;
  const symbol = drawing.symbols.find(s => s.part.id === selected);
  const part = symbol?.part;
  const strip = drawing.junctions.find(j => j.id === selected)?.strip;
  const option = (id: string, name: string) => h.option.attr("value", id).children(id + " · " + name);
  const empty = !drawing.symbols.length && !drawing.junctions.length;
  return h.aside.class("inspector").children(
    h.h2.children("Inspector"),
    m.copy ? h.p.children("Independent schematic. Edits leave the breadboard unchanged.") : null,
    !m.saved || m.notice ? h.div.class("wiring-note").attr("role", "alert")
      .children(m.notice || (m.conflict ? "This drawing changed in another tab. Your edits here are unsaved. Reload to see the newer draft."
        : "Unsaved. Keep this tab open until browser storage is available.")) : null,
    empty ? null : h.select.attr("aria-label", "Inspect element").value(selected)
      .on("input", ({ value }) => Action.Select({ id: value })).children(
        h.option.attr("value", "").children("Circuit overview"),
        ...drawing.symbols.map(({ part }) => option(part.id, labels[part.kind])),
        ...drawing.junctions.map(({ id }) => option(id, "Junction")),
        ...drawing.wires.map(({ id, from, to }) => option(id, "Wire · " + from + " to " + to)),
      ),
    part ? settings(h, part, Action.Toggle(), value => Action.SetValue({ value })) : null,
    symbol?.origin ? h.div.class("origins").children(
      h.strong.children("Original holes"),
      h.p.children(selected + ".a → " + symbol.origin.a),
      h.p.children(selected + ".b → " + symbol.origin.b),
    ) : null,
    strip ? h.p.children("Original strip · " + strip) : null,
    selected ? h.div.class("row edit-actions").children(
      part ? h.button.on("click", Action.Rotate()).children("Rotate 90°")
        : drawing.junctions.some(j => j.id === selected)
          ? h.button.on("click", Action.Endpoint({ id: selected })).children("Wire from here") : null,
      h.button.class("remove").on("click", Action.Delete()).children("Delete"),
    ) : null,
    empty ? h.section.class("first-loop").children(
      h.strong.children("Build your first loop"),
      h.ol.children(
        h.li.children("Choose Supply and click the grid to place it. Add a switch, a resistor and an LED."),
        h.li.children("Select a part and press R to rotate it."),
        h.li.children("Click two terminal circles to join them. Click the grid in between to add a bend."),
        h.li.children("Wire + through the switch and resistor to the LED’s anode (a). Connect its cathode (b) to −."),
      ),
    ) : readings(h, m, report, part),
    empty ? null : guidance(h, m, report),
    m.pending ? h.p.children("Wiring from " + m.pending.from + ". Click a pin or wire to finish, or the grid to bend.")
      : !empty && !selected ? h.p.children("Click a part to edit it or a wire to measure its voltage.") : null,
    h.div.class("sketch-keys").children(
      h.div.children("R rotate · Delete remove · Esc cancel"),
      h.div.children("Arrows move or pan · Ctrl+Z undo"),
    ),
  );
}
