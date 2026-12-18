import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { frequencyResponse } from "./ac.js";
import { frequencyLabels } from "./frequency-labels.js";
import { Device, type Circuit } from "./circuit.js";
import { expandNetworks } from "./network.js";

const Events = UiSchema.TaggedEnum({ Visible: { open: Schema.Boolean } });
const Props = Schema.Struct({ circuit: Schema.Struct({
  parts: Schema.Array(Device), connections: Schema.Record(Schema.String, Schema.String), selection: Schema.NullOr(Schema.String),
}) });
const State = Schema.Struct({
  open: Schema.Boolean, input: Schema.String, output: Schema.String, error: Schema.String,
  start: Schema.String, stop: Schema.String, cursor: Schema.Int,
  points: Schema.Array(Schema.Struct({
    hz: Schema.Finite, label: Schema.String, gain: Schema.Finite, volts: Schema.Finite,
    db: Schema.NullOr(Schema.Finite), phase: Schema.NullOr(Schema.Finite),
  })),
});
type State = typeof State.Type;
const Action = UiSchema.TaggedEnum({
  Open: {}, Close: {}, Output: { id: Schema.String }, Cursor: { index: Schema.Int },
  Edit: { field: Schema.Literals(["start", "stop"]), value: Schema.String }, Range: {},
});
type H = Html.H<typeof Action.Type>;

const count = 161;
const idle: State = {
  open: false, input: "", output: "", start: "10", stop: "100000", cursor: (count - 1) / 2, points: [], error: "",
};
const number = (n: number) => String(Number(n.toPrecision(5)));
const decimal = (n: number) => Math.abs(n) < 0.005 ? "0.00" : n.toFixed(2);
const frequency = (hz: number) => hz >= 1e6 ? number(hz / 1e6) + " MHz" :
  hz >= 1000 ? number(hz / 1000) + " kHz" : number(hz) + " Hz";
const outputs = (c: Circuit) => expandNetworks(c).parts.filter(p =>
  p.kind === "source" || p.kind === "resistor" || p.kind === "capacitor" || p.kind === "inductor" || p.kind === "switch");

function measure(circuit: Circuit, state: State): State {
  const start = Number(state.start), stop = Number(state.stop);
  if (stop <= start) {
    return { ...state, points: [], error: "Choose a stop frequency higher than the start frequency." };
  }
  try {
    const response = frequencyResponse(circuit, state.output, start, stop, count);
    const labels = frequencyLabels(response.points.map(p => p.hz));
    if (!labels) return { ...state, points: [], error: "Widen the frequency range to distinguish all " + count + " samples." };
    const points = response.points.map((p, i) => ({ ...p, label: labels[i]! }));
    return { ...state, input: response.input, points, error: "" };
  } catch (error) {
    return { ...state, points: [], error: error instanceof Error ? error.message : "Sweep unavailable." };
  }
}

function plot(h: H, m: State) {
  const { points, cursor } = m;
  // Keep the plotted scale attached to the last sweep while editing the next one.
  const start = points[0]!.hz, stop = points.at(-1)!.hz;
  const left = 80, right = 770, width = right - left;
  const x = (i: number) => (left + width * i / (count - 1)).toFixed(2);
  const span = Math.log10(stop / start);
  // Label decades, falling back to evenly spaced samples on narrow sweeps.
  const ticks = span < 1.5
    ? Array.from({ length: 5 }, (_, i) => Math.round(i * (count - 1) / 4)).map(i => ({ label: points[i]!.label, x: x(i) }))
    : [start, ...Array.from({ length: 8 }, (_, i) => 10 ** (i - 1)).filter(hz =>
        Math.log10(hz / start) / span > 0.13 && Math.log10(stop / hz) / span > 0.13), stop]
      .map(hz => ({ label: frequency(hz), x: String(left + width * Math.log10(hz / start) / span) }));
  const db = points.map(p => p.db ?? 0);
  const min = Math.min(-4, ...db), max = Math.max(0, ...db);
  const spacing = (max - min) / 5;
  const decade = 10 ** Math.floor(Math.log10(spacing));
  const step = [1, 2, 5, 10].find(n => n * decade >= spacing)! * decade;
  const phase = points.some(p => Math.abs(p.phase ?? 0) > 90) ? 180 : 90;
  function panel(key: "db" | "phase", top: number, low: number, high: number, unit: number, color: string) {
    const y = (v: number) => (top + 118 * (high - v) / (high - low)).toFixed(2);
    const tick = (v: number) => h.g.children(
      h.line.attrs({ x1: String(left), x2: String(right), y1: y(v), y2: y(v), stroke: v === 0 ? "#829e96" : "#375450" }),
      h.svgText.attrs({ x: "69", y: y(v), dy: "5", "text-anchor": "end" }).children(v + (key === "db" ? " dB" : "°")),
    );
    const path = points.map((p, i) => {
      const v = p[key], prev = points[i - 1]?.[key];
      if (v === null) return "";
      // A phase wrap is a discontinuity in the displayed angle, not a vertical edge.
      const move = prev == null || (key === "phase" && Math.abs(v - prev) > 180);
      return (move ? "M" : "L") + x(i) + " " + y(v);
    }).join("");
    const value = points[cursor]![key];
    return h.g.children(
      ...ticks.map(t => h.line.attrs({ x1: t.x, x2: t.x, y1: y(low), y2: y(high), stroke: "#375450" })),
      ...Array.from({ length: (high - low) / unit + 1 }, (_, i) => tick(low + i * unit)),
      key === "db" ? h.line.attrs({ x1: String(left), x2: String(right), y1: y(-3), y2: y(-3),
        stroke: "#86bba9", "stroke-dasharray": "5 5" }) : null,
      h.line.attrs({ x1: x(cursor), x2: x(cursor), y1: y(low), y2: y(high), stroke: "#e7fffa" }),
      h.path.attrs({ d: path, fill: "none", stroke: color, "stroke-width": "2.8", "stroke-linejoin": "round" }),
      value === null ? null : h.circle.attrs({ cx: x(cursor), cy: y(value), r: "5", fill: "#142d2b",
        stroke: color, "stroke-width": "3" }),
    );
  }
  return h.svg.class("scope-plot").attrs({ viewBox: "0 0 820 324", role: "img",
    "aria-label": m.output + " gain and phase relative to " + m.input + " versus frequency on a logarithmic scale",
  }).children(
    panel("db", 12, Math.floor(min / step) * step, Math.ceil(max / step) * step, step, "#77f2c7"),
    panel("phase", 168, -phase, phase, phase / 2, "#ffbe69"),
    ...ticks.map(t => {
      // Let the last long label use the plot's right margin without clipping.
      const wide = t === ticks.at(-1) && t.label.length > 10;
      return h.svgText.attrs({ x: wide ? String(right + 40) : t.x, y: "315",
        "text-anchor": wide ? "end" : "middle" }).children(t.label);
    }),
  );
}

function display(h: H, circuit: Circuit, m: State) {
  const p = m.points[m.cursor];
  const source = circuit.parts.find(d => d.id === m.input);
  const peak = source?.kind === "source" ? source.generator?.amplitude ?? 1 : 1;
  const gain = (p?.db == null ? "−∞" : decimal(p.db)) + " dB";
  const phase = p?.phase == null ? "Undefined" : decimal(p.phase) + "°";
  const field = (name: "start" | "stop", label: string) => h.label.children(label,
    h.input.attrs({ name, type: "number", required: "", min: "0.1", max: "1000000", step: "any",
      "aria-label": label }).value(m[name]).on("input", ({ value }) => Action.Edit({ field: name, value })));
  const reading = (label: string, value: string) => h.div.children(h.span.children(label), h.strong.children(value));
  return h.div.children(
    h.div.class("row").children(h.h2.children("Frequency response"), h.button.on("click", Action.Close()).children("Close")),
    h.form.class("ac-options").on("submit", Action.Range()).children(
      h.label.children("Output · a − b", h.select.attr("aria-label", "Output").value(m.output)
        .on("input", ({ value }) => Action.Output({ id: value }))
        .children(...outputs(circuit).map(d => h.option.attr("value", d.id).children(d.id + " · " + d.kind)))),
      field("start", "Start (Hz)"), field("stop", "Stop (Hz)"),
      h.button.class("primary").attr("type", "submit").children("Sweep"),
    ),
    m.error ? h.div.class("wiring-note").attr("role", "alert").children(m.error) : null,
    p ? h.section.class("scope-screen").children(
      h.div.class("ac-readings").children(
        reading("Cursor", p.label), reading("Gain", gain + " · " + number(p.gain) + "×"),
        reading("Phase", phase), reading(m.output + " peak", number(p.volts) + " V"),
      ),
      plot(h, m),
      h.div.class("ac-slider").children(
        h.input.attrs({ type: "range", min: "0", max: String(count - 1), step: "1", "aria-label": "Frequency cursor",
          "aria-valuetext": p.label + ", gain " + gain + ", phase " + phase })
          .value(String(m.cursor)).on("input", ({ value }) => Action.Cursor({ index: Number(value) })),
      ),
      h.div.class("ac-caption").children("Log frequency · " + count + " samples · " + m.input + " sine · " + number(peak) + " V peak"),
    ) : null,
    h.p.class("scope-help").children(
      "The sweep tests a sine wave at each frequency, ignoring DC offset and waveform shape. ",
      "At 0 dB the output matches the input amplitude. The dashed line at −3 dB marks about 71%. ",
      p?.phase === null ? "Zero output has no measurable phase." : "Negative phase means the output lags behind the input.",
    ),
  );
}

export function canSweep(circuit: Circuit) {
  circuit = expandNetworks(circuit);
  return circuit.parts.some(p => p.kind === "source") && circuit.parts.length > 1 &&
    outputs(circuit).length === circuit.parts.length;
}

export const Sweep = Html.component({
  name: "FrequencyResponse", props: Props, model: State, message: Action, events: Events,
}).make({
  init: () => idle,
  update: ($, msg) => {
    const { circuit } = $.props;
    switch (msg._tag) {
      case "Open": {
        const parts = outputs(circuit);
        const kind = parts.some(p => p.kind === "inductor") ? "resistor" : "capacitor";
        const preferred = kind === "resistor" ? "R1" : "C1";
        const output = (parts.find(p => p.kind === kind && p.id === preferred) ?? parts.find(p => p.kind === kind)
          ?? parts.find(p => p.kind !== "source") ?? parts[0])?.id ?? "";
        return $.set(measure(circuit, { ...idle, output, open: true })).emit(Events.Visible({ open: true }));
      }
      case "Close": return $.set(idle).emit(Events.Visible({ open: false }));
      case "Output": return measure(circuit, { ...$.model, output: msg.id });
      case "Edit": return { ...$.model, [msg.field]: msg.value };
      case "Range": return measure(circuit, $.model);
      case "Cursor": return { ...$.model, cursor: Math.max(0, Math.min(count - 1, msg.index)) };
    }
  },
  view: (h, m) => h.div.class("scope-launch").children(
    h.button.on("click", Action.Open()).children("Frequency response"),
    h.p.children("Sweep a sine wave to see which frequencies pass through your circuit."),
    h.dialog.class("scope").modal(m.open).attr("aria-label", "Frequency response").on("cancel", Action.Close())
      .children(m.open ? display(h, h.props.circuit, m) : null),
  ),
});
