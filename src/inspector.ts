import type { Html } from "effect/ui/html";
import { pulseSummary, resistorMarking } from "./component-labels.js";
import { resistance, type Circuit, type Device, type Report } from "./circuit.js";
import { format, instruments, scaled, troubleshooting } from "./multimeter.js";
import { Action, type Sketch } from "./sketch.js";
import { microfarads } from "./symbols.js";
import { Scope } from "./scope.js";
import { compatibleStep } from "./playback.js";
import { Sweep, canSweep } from "./ac-panel.js";
import { modelName } from "./library.js";
import { expandNetworks } from "./network.js";
import { Analyzer, pinout } from "./logic-panel.js";
import { MemoryPanel } from "./memory-panel.js";
import { guide, letters } from "./letters.js";
import { isMemory, memoryImage } from "./memory.js";
import { commonAnode, isDisplay, isDecoder, isPair, partNumber } from "./packages.js";
import { readDrawing } from "./portable.js";
import type { WireReading } from "./wire-readings.js";
import { referenceSupply, voltageAt } from "./measure.js";
import parallel from "../examples/parallel.breaded.json?raw";
import indicators from "../examples/two-leds.breaded.json?raw";
import rc from "../examples/rc.breaded.json?raw";
import filter from "../examples/ac-rc.breaded.json?raw";
import resonance from "../examples/ac-rlc.breaded.json?raw";
import led from "../examples/led.breaded.json?raw";
import divider from "../examples/divider.breaded.json?raw";
import rectifier from "../examples/rectifier.breaded.json?raw";
import transistor from "../examples/switch.breaded.json?raw";
import amplifier from "../examples/amplifier.breaded.json?raw";
import nand from "../examples/nand.breaded.json?raw";
import xor from "../examples/xor-comparison.breaded.json?raw";
import timer from "../examples/timer.breaded.json?raw";
import count from "../examples/count.breaded.json?raw";
import packagedFilter from "../examples/packaged-filter.breaded.json?raw";

const examples = [
  ["Charging capacitor", rc], ["Diode rectifier", rectifier], ["Transistor switch", transistor],
  ["RC low-pass filter", filter], ["RLC resonance", resonance],
  ["Transistor amplifier", amplifier], ["74LS00 NAND indicator", nand], ["Compare two XOR chips", xor],
  ["LED loop", led], ["Voltage divider", divider], ["555 clock & single step", timer],
  ["Count to nine", count],
  ["Packaged RC filter", packagedFilter],
  ["Parallel resistors", parallel],
  ["Two LED branches", indicators],
] as const;

type H = Html.H<Action>;
const labels = { source: "Supply", led: "LED", resistor: "Resistor", switch: "Switch", capacitor: "Capacitor", inductor: "Inductor",
  diode: "Diode", npn: "NPN transistor", ic: "74LS00" };

export function settings<M>(h: Html.H<M>, part: Device, circuit: Circuit, toggle: M, set: (value: number) => M,
  configure: (p: Device) => M, signalLimit: M) {
  if (part.kind === "ic" && isMemory(part.chip)) return MemoryPanel(h, {
    props: { id: part.id, kind: part.chip, image: memoryImage(part.chip, part.image), circuit },
    onEmit: event => configure({ ...part, image: event.image }),
  });
  if (part.kind === "ic" && part.chip === "74LS173A") return h.div.class("chip-info").children(
    h.strong.children("4-bit register · 18 ns"),
    h.p.children("Wire pin 16 to 5 V and pin 8 to ground. Ground M and N to see Q. Raising either releases the outputs without erasing the stored bits."),
    h.p.children("With G1 and G2 low, CLK rising copies D to Q. Raise either to hold. Raising CLR resets all four bits."),
  );
  if (part.kind === "ic" && part.chip === "74LS245") return h.div.class("chip-info").children(
    h.strong.children("8-bit bus transceiver · 8 ns"),
    h.p.children("Wire pin 20 to 5 V and pin 10 to ground. Pull /OE low to connect the two sides. DIR high copies A to B, low copies B to A."),
    h.p.children("Raise /OE to release both sides. A released pin can still read a bit driven by another chip."),
  );
  if (part.kind === "ic" && part.chip === "74LS283") return h.div.class("chip-info").children(
    h.strong.children("4-bit adder · 16 ns"),
    h.p.children("Wire pin 16 to 5 V and pin 8 to ground. Add A and B plus C0. Pin names ending in 1 are the least significant bits."),
    h.p.children("S1–S4 show the low four bits. Connect C4 to C0 of the next adder to pass a carry into the upper four bits."),
  );
  if (part.kind === "ic" && isPair(part.chip)) return h.div.class("chip-info").children(
    h.strong.children("Two-digit counter · 00 to " + (part.chip === "COUNT24" ? "23" : "59")),
    h.p.children("Connect pin 14 to 5 V and pin 7 to ground. Set RESET low and EN high to count rising edges on CLK."),
    h.p.children("Q0–Q3 drive the units decoder and T0–T3 drive the tens. Connect CARRY to the next counter’s CLK to advance it on rollover."),
  );
  if (part.kind === "ic" && part.chip === "BCD10") return h.div.class("chip-info").children(
    h.strong.children("Decade counter · 0 to 9"),
    h.p.children("Power pin 10 with 5 V and ground pin 5. Tie EN high and RESET low. Each rising edge at CLK adds one."),
    h.p.children("Q0, Q1, Q2 and Q3 represent 1, 2, 4 and 8. CARRY goes high on 9 → 0. A high RESET clears the count."),
  );
  if (part.kind === "ic" && isDecoder(part.chip)) return h.div.class("chip-info").children(
    h.strong.children(part.chip === "HEX-CC" ? "Hex decoder · 0 to F" : "Binary-coded decimal decoder"),
    h.p.children("Power pin 16 with 5 V and ground pin 8. Wire Q0–Q3 to D0–D3. Match a–g to the display through seven separate 330 Ω resistors."),
    h.p.children(part.chip === "BCD-CA" ? "Low lights a common-anode segment." : "High lights a common-cathode segment."),
  );
  if (part.kind === "ic" && isDisplay(part.chip)) return h.div.class("chip-info").children(
    h.strong.children(commonAnode(part.chip) ? "Common anode · connect pin 3 or 8 to 5 V" : "Common cathode · connect pin 3 or 8 to ground"),
    h.p.children("Use one 330 Ω series resistor per segment, including the optional decimal point. Both COM pins are joined internally."),
    h.p.children("The pinout shows the signals before the resistors. Probe the pins for actual voltages."),
  );
  if (part.kind === "ic" && part.chip === "NE555") return h.div.class("chip-info").children(
    h.strong.children("555 timer · free-running clock"),
    h.p.children("Ground pin 1. Wire pins 8 and 4 to 5 V. Pin 3 is the clock output."),
    h.p.children("Join 2 and 6. Add one resistor from 8 to 7, another from 7 to 6 and a capacitor from 6 to ground. Leave 5 open."),
    h.p.children("Edit either resistor to change the rhythm. Open the logic analyzer to try a single pulse."),
  );
  if (part.kind === "ic" && typeof part.chip !== "string") {
    const { name, model, pins } = part.chip;
    const power = pins.find(p => p.role === "power"), ground = pins.find(p => p.role === "ground");
    return h.div.class("chip-info").children(
      h.strong.children(name),
      h.p.children(modelName(part.chip) + (model.kind === "network" ? " · " + model.branches.length + " branches" : " · 10 ns delay")),
      model.kind === "machine" ? h.p.children("A rising edge on " + model.clock + " advances the state. Hold " +
        model.reset + " high to reset to " + model.initial + ".") : null,
      h.p.children(model.kind === "network" ? "Probe the numbered pins with the meter. Internal branches start with " + part.id + ":"
        : power && ground ? "5 V at pin " + power.number + ", ground at pin " + ground.number + "."
        : "Ideal power. Only the signal pins need wiring."),
      h.details.children(h.summary.children("Placed definition"),
        h.pre.children(JSON.stringify(part.chip, null, 2))),
    );
  }
  if (part.kind === "ic") return h.p.children("Four NAND gates · 5 V at pin 14, ground at pin 7. Each output goes low when both inputs are high.");
  if (part.kind === "switch") {
    return h.div.class("row").children(
      h.strong.children(part.closed ? "Closed" : "Open"),
      h.button.class("primary").on("click", toggle).children(part.closed ? "Open switch" : "Close switch"),
    );
  }
  const field = (name: string, label: string, value: number, bounds: { min?: string; max?: string } = {}) =>
    h.label.children(label, h.input.attrs({ name, type: "number", required: "", step: "any", value: String(value), ...bounds }));
  if (part.kind === "diode" || part.kind === "npn") {
    return h.div.class("signal").children(
      h.p.children(part.kind === "npn" ? "a · collector, base · control, b · emitter" : "a · anode, b · cathode"),
      h.details.children(
        h.summary.children("Model parameters"),
        h.form.key(JSON.stringify(part)).on("submit", ({ fields }) => {
          const saturation = Number(fields.saturation), limit = Number(fields.limit) / 1000;
          if (!(saturation > 0 && limit > 0)) return;
          if (part.kind === "diode") {
            const ideality = Number(fields.ideality);
            if (ideality > 0) return configure({ ...part, saturation, limit, ideality });
          } else {
            const beta = Number(fields.beta), reverseBeta = Number(fields.reverseBeta);
            if (beta > 0 && reverseBeta > 0) return configure({ ...part, saturation, limit, beta, reverseBeta });
          }
        }).children(
          field("saturation", "Saturation current (A)", part.saturation, { min: "1e-30" }),
          part.kind === "diode" ? field("ideality", "Ideality factor", part.ideality, { min: "0.01" })
            : h.div.children(field("beta", "Forward gain", part.beta, { min: "0.001" }),
              field("reverseBeta", "Reverse gain", part.reverseBeta, { min: "0.001" })),
          field("limit", part.kind === "npn" ? "Collector limit (mA)" : "Current limit (mA)", part.limit * 1000, { min: "0.000001" }),
          h.button.class("primary").attr("type", "submit").children("Apply model"),
        ),
      ),
      h.button.class("wave").on("click", configure({ ...part, damaged: !part.damaged }))
        .children(part.damaged ? "Repair" : "Simulate damage"),
    );
  }
  if (part.kind === "inductor") {
    return h.form.class("signal").key(JSON.stringify(part)).on("submit", ({ fields }) => {
      const mh = Number(fields.mh);
      // 0.000001 / 1000 rounds just below 1 nH.
      if (mh >= 1e-6 && mh <= 100000) return configure({ ...part, henries: Math.max(1e-9, mh / 1000) });
    }).children(
      field("mh", "Inductance (mH)", Number((part.henries * 1000).toPrecision(15)), { min: "0.000001", max: "100000" }),
      h.p.children("A coil resists changes in current. In steady DC this ideal coil acts like a wire."),
      h.button.class("primary").attr("type", "submit").children("Apply"),
    );
  }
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
  if (part.kind === "resistor") {
    const marking = resistorMarking(part);
    return h.div.children(setting,
      h.details.class("tolerance").children(
        h.summary.children(marking.summary),
        h.p.children(marking.range),
        h.form.key(JSON.stringify(part)).on("submit", ({ fields }) => {
          const deviation = Number(fields.deviation) / 100;
          return Math.abs(deviation) <= 0.5 ? configure({ ...part, deviation }) : undefined;
        }).children(
          field("deviation", "Deviation from nominal (%)", (part.deviation ?? 0) * 100, { min: "-50", max: "50" }),
          h.button.class("primary").attr("type", "submit").children("Apply deviation"),
        ),
      ),
      part.deviation ? h.p.children("Effective resistance · " + Number(resistance(part).toPrecision(14)) + " Ω") : null,
      marking.outside ? h.p.attr("role", "alert").children("Outside the gold band’s ±5% tolerance.") : null,
    );
  }
  if (part.kind !== "source") return setting;
  const pulse = part.pulse;
  if (part.generator) {
    const { wave, amplitude, hz } = part.generator;
    return h.form.class("signal").key(JSON.stringify(part)).on("submit", ({ fields }) => {
      const { shape } = fields;
      if (Math.abs(Number(fields.offset)) + Number(fields.amplitude) > 1000) return signalLimit;
      if (shape === "sine" || shape === "triangle" || shape === "square") {
        return configure({ ...part, volts: Number(fields.offset),
          generator: { wave: shape, hz: Number(fields.hz), amplitude: Number(fields.amplitude) } });
      }
    }).children(
      h.label.children("Waveform", h.select.attr("name", "shape").children(
        ...["sine", "triangle", "square"].map(w => {
          const option = h.option.attr("value", w);
          return (w === wave ? option.attr("selected", "") : option).children(w[0]!.toUpperCase() + w.slice(1));
        }))),
      field("hz", "Frequency (Hz)", hz, { min: "0.1", max: "1000000" }),
      field("amplitude", "Peak amplitude (V)", amplitude, { min: "1e-12", max: "1000" }),
      field("offset", "DC offset (V)", part.volts, { min: "-1000", max: "1000" }),
      h.p.children("The signal swings above and below the offset by the peak amplitude. Keep both peaks within ±1000 V."),
      h.div.class("row").children(
        h.button.class("primary").attr("type", "submit").children("Apply signal"),
        h.button.attr("type", "button").on("click", configure({ kind: "source", volts: part.volts, id: part.id })).children("Use DC"),
      ),
    );
  }
  if (!pulse) return h.div.children(setting,
    h.button.class("wave").on("click", configure({ ...part, volts: 0,
      generator: { wave: "sine", hz: 1000, amplitude: 1 } })).children("Use function generator"),
    h.button.class("wave").on("click", configure({ ...part, pulse: { low: 0, period: 1, duty: 0.5 } })).children("Use pulse train"));
  const ms = Number((pulse.period * 1000).toPrecision(12));
  const percent = Number((pulse.duty * 100).toPrecision(12));
  return h.form.class("signal").key(JSON.stringify(part)).on("submit", ({ fields }) => {
    const volts = Number(fields.first), low = Number(fields.second);
    const period = Number(fields.period) === ms ? pulse.period : Number(fields.period) / 1000;
    const duty = Number(fields.duty) === percent ? pulse.duty : Number(fields.duty) / 100;
    if (Number.isFinite(volts) && Number.isFinite(low) && Number.isFinite(period) && period > 0 && duty > 0 && duty < 1) {
      return configure({ ...part, volts, pulse: { low, period, duty } });
    }
  }).children(
    h.p.children("Applied pulse · " + pulseSummary(part)),
    h.p.children("The meter holds the starting voltage. Use the logic analyzer for IC signals or the scope for analog pulses."),
    field("first", "Starting voltage (V)", part.volts),
    field("second", "Second voltage (V)", pulse.low),
    field("period", "Period (ms)", ms, { min: "0.000002" }),
    field("duty", "Time at starting voltage (%)", percent, { min: "0.001", max: "99.999" }),
    hasScope(expandNetworks(circuit).parts) && compatibleStep(circuit) === undefined ? h.p.attr("role", "alert")
      .children("No available oscilloscope scale fits all signals. Try a 20 ms period at 50% duty.") : null,
    h.div.class("row").children(
      h.button.class("primary").attr("type", "submit").children("Apply pulse"),
      h.button.attr("type", "button").on("click", configure({ kind: "source", volts: part.volts, id: part.id })).children("Use DC"),
    ),
  );
}

function overlays(h: H, m: Sketch) {
  const button = (layer: "voltage" | "current", label: string) =>
    h.button.attr("aria-pressed", m[layer] ? "true" : "false").on("click", Action.Overlay({ layer })).children(label);
  return h.section.class("wire-options").children(
    h.div.class("row").children(button("voltage", "Voltage colors"), button("current", "Current flow")),
    m.voltage ? h.p.children("DC voltage · Red is positive, blue negative and charcoal zero. Dashed wires have no reading.") : null,
    m.current ? h.p.children("Arrows show conventional DC current. Select a wire to check its direction and amount.") : null,
  );
}

function wireCurrent(h: H, { amps, reason, from, to }: WireReading) {
  if (amps === null) {
    const why = reason === "loop" ? "Ideal wires form a loop. The split between paths is unknown."
      : reason === "floating" ? "This wire floats without a voltage reference."
      : reason === "unsupported" ? "A logic chip lacks pin current measurements."
      : "The circuit has no DC solution.";
    return h.div.children(h.strong.children("Current unknown"),
      h.div.class("net-pins").children(from + " · " + to), h.div.children(why));
  }
  return h.div.children(
    h.strong.children(scaled(Math.abs(amps), "A")),
    h.div.class("net-pins").children(amps < 0 ? to + " → " + from : from + (amps ? " → " : " · ") + to),
  );
}

function readings(h: H, m: Sketch, circuit: Circuit, report: Report, part: Device | undefined, links: Readonly<Record<string, string>>,
  wire: WireReading | undefined) {
  const source = referenceSupply(circuit, report);
  const voltage = (id: string) => {
    const net = links[id];
    if (!net) return "Unwired";
    const volts = voltageAt(report, net);
    if (volts !== null) return format(volts) + " V";
    return report.diagnostics.some(d => d.code === "Floating" && d.net === net) ? "Floating" : "—";
  };
  const device = m.selected ? part : source;
  if (!device) {
    if (!m.selected) return null;
    const pins = Object.keys(links).filter(key => key.includes(".") && links[key] === links[m.selected]);
    return h.section.class("meter").children(
      source ? "Net voltage relative to " + source.id + ".b" : "Net voltage", h.output.children(voltage(m.selected)),
      wire ? wireCurrent(h, wire) : null,
      h.small.children(pins.length ? "Connected pins" : "No component pins connected"),
      h.div.class("net-pins").children(pins.join(" · ")),
    );
  }
  const { id, kind } = device;
  if (device.kind === "ic") return pinout(h, device, report, m.drawing.symbols.find(s => s.part.id === id)?.origin?.holes, links);
  const amps = report.measurements?.amps[id];
  const milli = amps === undefined || Number.isFinite(amps * 1000);
  const pin = (suffix: string, name: string) => h.div.class("row").children(
    h.span.children(id + suffix + name), h.strong.children(voltage(id + suffix)),
  );
  return h.section.class("meter").children(
    kind === "source" ? "Current out of " + id + ".a" : kind === "npn" ? "Collector current · " + id : "Current through " + id + " · a → b",
    h.output.children(amps === undefined ? "—" : format((kind === "source" ? -amps : amps) * (milli ? 1000 : 1)),
      h.small.children(milli ? " mA" : " A")),
    pin(".a", kind === "led" || kind === "diode" ? " · anode" : kind === "source" ? " · +" : kind === "npn" ? " · C" : ""),
    kind === "npn" ? pin(".base", "") : null,
    pin(".b", kind === "led" || kind === "diode" ? " · cathode" : kind === "source" ? " · −" : kind === "npn" ? " · E" : ""),
    source ? h.small.children("Voltages relative to " + source.id + ".b") : null,
  );
}

function hasScope(parts: Circuit["parts"]) {
  return !parts.some(p => p.kind === "ic") && parts.some(p => p.kind === "capacitor" || p.kind === "inductor" ||
    p.kind === "diode" || p.kind === "npn" || (p.kind === "source" && p.generator));
}

export function analyzers<M>(h: Html.H<M>, circuit: Circuit, onEmit: (event: { open: boolean }) => M) {
  const { parts } = expandNetworks(circuit);
  if (parts.some(p => p.kind === "ic")) return Analyzer(h, { props: { circuit }, onEmit });
  return h.div.children(
    hasScope(parts) ? Scope(h, { props: { circuit }, onEmit }) : null,
    canSweep(circuit) ? Sweep(h, { props: { circuit }, onEmit }) : null,
  );
}

export function inspector(h: H, m: Sketch, circuit: Circuit, report: Report, names: Readonly<Record<string, string>>,
  wires: readonly WireReading[]) {
  const { drawing, selected } = m;
  const symbol = drawing.symbols.find(s => s.part.id === selected);
  const wire = wires.find(w => w.id === selected);
  const part = symbol?.part;
  const strip = drawing.junctions.find(j => j.id === selected)?.strip;
  const option = (id: string, name: string) => h.option.attr("value", id).children(id + " · " + name);
  const empty = !drawing.symbols.length && !drawing.junctions.length;
  return h.aside.class("inspector").children(
    letters(h, report, id => drawing.symbols.find(s => s.part.id === id)!.at),
    instruments(h, circuit, report, names, m.meter, m.selected, meter => Action.Meter({ meter })),
    drawing.wires.length ? overlays(h, m) : null,
    analyzers(h, circuit, event => Action.Files({ open: event.open })),
    h.details.class("examples").children(h.summary.children("Example circuits"),
      h.form.on("submit", ({ fields }) => {
        const item = examples[Number(fields.example)];
        if (item) return Action.Load({ drawing: readDrawing(JSON.parse(item[1])).data });
      }).children(
        h.select.attrs({ name: "example", "aria-label": "Example circuit" }).children(
          ...examples.map(([name], index) => h.option.attr("value", String(index)).children(name))),
        empty ? null : h.p.children("This replaces your drawing. Undo restores it."),
        h.button.attr("type", "submit").children(empty ? "Load example" : "Replace with example"),
      ),
    ),
    m.copy ? h.p.children("Independent schematic. Edits leave the breadboard unchanged.") : null,
    !m.saved || m.notice ? h.div.class("wiring-note").attr("role", "alert")
      .children(m.notice || (m.conflict ? "This drawing changed in another tab. Your edits here are unsaved. Reload to see the newer draft."
        : "Unsaved. Keep this tab open until browser storage is available.")) : null,
    empty ? null : h.select.attr("aria-label", "Inspect element").value(selected)
      .on("input", ({ value }) => drawing.symbols.some(s => s.part.id === value)
        ? Action.Locate({ id: value }) : Action.Select({ id: value })).children(
        h.option.attr("value", "").children("Circuit overview"),
        ...drawing.symbols.map(({ part }) => option(part.id, part.kind === "ic" ? partNumber(part) : labels[part.kind])),
        ...drawing.junctions.map(({ id }) => option(id, "Junction")),
        ...drawing.wires.map(({ id, from, to }) => option(id, "Wire · " + from + " to " + to)),
      ),
    part?.kind === "ic" ? guide(h, part, report.logic?.displays?.[part.id]?.lit ?? "") : null,
    part ? settings(h, part, circuit, Action.Toggle(), value => Action.SetValue({ value }), part => Action.Configure({ part }), Action.SignalLimit()) : null,
    symbol?.origin && part?.kind !== "ic" ? h.div.class("origins").children(
      h.strong.children("Original holes"),
      h.p.children(selected + ".a → " + symbol.origin.a),
      symbol.origin.base ? h.p.children(selected + ".base → " + symbol.origin.base) : null,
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
    ) : m.meter.open && !wire ? null : readings(h, m, circuit, report, part, names, wire),
    ...(empty ? [] : troubleshooting(h, circuit, report, id => Action.Locate({ id }))),
    m.pending ? h.p.children("Wiring from " + m.pending.from + ". Click a pin or wire to finish, or the grid to bend.")
      : !empty && !selected && !m.meter.open ? h.p.children("Click a part to edit it or a wire to measure voltage and current.") : null,
    h.div.class("sketch-keys").children(
      h.div.children("R rotate · Delete remove · Esc cancel"),
      h.div.children("Arrows move or pan · Ctrl+Z undo"),
    ),
  );
}
