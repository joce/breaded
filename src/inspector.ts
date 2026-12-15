import type { Html } from "effect/ui/html";
import type { Circuit, Device, Report } from "./circuit.js";
import { format, instruments, troubleshooting } from "./multimeter.js";
import { Action, type Sketch } from "./sketch.js";
import { microfarads } from "./symbols.js";
import { Scope } from "./scope.js";
import { readDrawing } from "./portable.js";
import example from "../examples/rc.breaded.json?raw";

const rc = readDrawing(JSON.parse(example)).data;

type H = Html.H<Action>;
const labels = { source: "Supply", led: "LED", resistor: "Resistor", switch: "Switch", capacitor: "Capacitor" };

export function settings<M>(h: Html.H<M>, part: Device, toggle: M, set: (value: number) => M, configure: (p: Device) => M) {
  if (part.kind === "switch") {
    return h.div.class("row").children(
      h.strong.children(part.closed ? "Closed" : "Open"),
      h.button.class("primary").on("click", toggle).children(part.closed ? "Open switch" : "Close switch"),
    );
  }
  const field = (name: string, label: string, value: number, bounds: { min?: string; max?: string } = {}) =>
    h.label.children(label, h.input.attrs({ name, type: "number", required: "", step: "any", value: String(value), ...bounds }));
  if (part.kind === "capacitor") {
    return h.form.class("signal").key(JSON.stringify(part)).on("submit", ({ fields }) => {
      const farads = Number(fields.capacitance) / 1e6, initial = Number(fields.initial);
      if (farads > 0 && Number.isFinite(farads) && Number.isFinite(initial)) return configure({ ...part, farads, initial });
    }).children(
      field("capacitance", "Capacitance (µF)", microfarads(part.farads), { min: "0.000001", max: "1000000" }),
      field("initial", "Initial voltage (V, a − b)", part.initial, { min: "-1000", max: "1000" }),
      h.button.class("primary").attr("type", "submit").children("Apply"),
    );
  }
  const [label, value] = part.kind === "source" ? ["Supply voltage (V)", part.volts] as const
    : part.kind === "led" ? ["Forward voltage (V)", part.drop] as const
    : ["Resistance (Ω)", part.ohms] as const;
  // Keep a draft through pointer movements. Remount on selection or committed value change.
  const setting = h.form.key(part.id + ":" + value).on("submit", ({ fields }) => {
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
  if (part.kind !== "source") return setting;
  const pulse = part.pulse;
  if (!pulse) return h.div.children(setting,
    h.button.class("wave").on("click", configure({ ...part, pulse: { low: 0, period: 1, duty: 0.5 } })).children("Use pulse train"));
  return h.form.class("signal").key(JSON.stringify(part)).on("submit", ({ fields }) => {
    const volts = Number(fields.high);
    const low = Number(fields.low), period = Number(fields.period) / 1000, duty = Number(fields.duty) / 100;
    if (Number.isFinite(volts) && Number.isFinite(low) && Number.isFinite(period) && period > 0 && duty > 0 && duty < 1) {
      return configure({ ...part, volts, pulse: { low, period, duty } });
    }
  }).children(
    h.p.children("The DC meter uses the high level. To see pulses on the oscilloscope, wire a capacitor and resistor."),
    field("high", "High voltage (V)", part.volts),
    field("low", "Low voltage (V)", pulse.low),
    field("period", "Period (ms)", Number((pulse.period * 1000).toPrecision(12)), { min: "0.000002" }),
    field("duty", "Time high (%)", Number((pulse.duty * 100).toPrecision(12)), { min: "0.001", max: "99.999" }),
    h.div.class("row").children(
      h.button.class("primary").attr("type", "submit").children("Apply pulse"),
      h.button.attr("type", "button").on("click", configure({ kind: "source", volts: part.volts, id: part.id })).children("Use DC"),
    ),
  );
}

function readings(h: H, m: Sketch, report: Report, part: Device | undefined, links: Readonly<Record<string, string>>) {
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

export function inspector(h: H, m: Sketch, circuit: Circuit, report: Report, names: Readonly<Record<string, string>>) {
  const { drawing, selected } = m;
  const symbol = drawing.symbols.find(s => s.part.id === selected);
  const part = symbol?.part;
  const strip = drawing.junctions.find(j => j.id === selected)?.strip;
  const option = (id: string, name: string) => h.option.attr("value", id).children(id + " · " + name);
  const empty = !drawing.symbols.length && !drawing.junctions.length;
  return h.aside.class("inspector").children(
    instruments(h, circuit, report, names, m.meter, m.selected, meter => Action.Meter({ meter })),
    circuit.parts.some(p => p.kind === "capacitor")
      ? Scope(h, { props: { circuit }, onEmit: event => Action.Files({ open: event.open }) })
      : h.details.class("try-rc").children(
        h.summary.children("Try a charging capacitor"),
        h.p.children("Watch a capacitor charge and discharge on the oscilloscope." +
          (empty ? "" : " This replaces your drawing. Undo restores it.")),
        h.button.on("click", Action.Load({ drawing: rc })).children(empty ? "Load RC example" : "Replace with RC example"),
      ),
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
    part ? settings(h, part, Action.Toggle(), value => Action.SetValue({ value }), part => Action.Configure({ part })) : null,
    symbol?.origin ? h.div.class("origins").children(
      h.strong.children("Original holes"),
      h.p.children(selected + ".a → " + symbol.origin.a),
      h.p.children(selected + ".b → " + symbol.origin.b),
    ) : null,
    strip ? h.p.children("Original strip · " + strip) : null,
    selected ? h.div.class("row edit-actions").children(
      part ? h.button.on("click", Action.Rotate()).children("Rotate 90°")
        : !m.meter.picking && drawing.junctions.some(j => j.id === selected)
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
    ) : m.meter.open ? null : readings(h, m, report, part, names),
    ...(empty ? [] : troubleshooting(h, circuit, report, id => Action.Locate({ id }))),
    m.pending ? h.p.children("Wiring from " + m.pending.from + ". Click a pin or wire to finish, or the grid to bend.")
      : !empty && !selected && !m.meter.open ? h.p.children("Click a part to edit it or a wire to measure its voltage.") : null,
    h.div.class("sketch-keys").children(
      h.div.children("R rotate · Delete remove · Esc cancel"),
      h.div.children("Arrows move or pan · Ctrl+Z undo"),
    ),
  );
}
