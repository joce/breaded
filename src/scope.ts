import { Effect, Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html, HtmlFiles, HtmlSubscription } from "effect/ui/html";
import { Device, type Circuit } from "./circuit.js";
import { expandNetworks } from "./network.js";
import { lcRate } from "./transient.js";
import { Control, Screen, compatibleStep, idle, playback, presetSteps, sweep, switched } from "./playback.js";

const Events = UiSchema.TaggedEnum({ Visible: { open: Schema.Boolean } });
const Props = Schema.Struct({ circuit: Schema.Struct({
  parts: Schema.Array(Device), connections: Schema.Record(Schema.String, Schema.String), selection: Schema.NullOr(Schema.String),
}) });
const Export = Command.make("ExportSamples", { args: { text: Schema.String } }, ({ text }) =>
  HtmlFiles.download(new File([text], "breaded-scope.json", { type: "application/json" })).pipe(Effect.as(Component.noop)),
);
type H = Html.H<Control>;

const number = (value: number) => String(Number(value.toPrecision(5)));
const duration = (seconds: number) => Math.abs(seconds) >= 1
  ? number(seconds) + " s" : Math.abs(seconds) >= 0.001 || seconds === 0
    ? number(seconds * 1000) + " ms" : number(seconds * 1e6) + " µs";
const voltage = (v: number | undefined) => v === undefined ? "—" : number(v) + " V";

function graph(h: H, m: Screen, source: string) {
  const { samples, trace, dt } = m;
  const values = samples.flatMap(s => [s.volts[source]!, s.volts[trace]!]);
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const range = high - low || 1;
  const x = (tick: number) => (68 + 720 * tick / sweep).toFixed(2);
  const y = (v: number) => (225 - 202 * (v - low) / range).toFixed(2);
  function line(id: string, color: string) {
    const path = samples.map((s, i) => {
      const a = x(s.tick), b = y(s.volts[id]!);
      if (!i) return "M" + a + " " + b;
      return id === source ? "H" + a + "V" + b : "L" + a + " " + b;
    }).join("");
    const last = samples.at(-1)!;
    return h.g.children(
      h.path.attrs({ d: path, fill: "none", stroke: color, "stroke-width": "2.8", "stroke-linejoin": "round" }),
      h.circle.attrs({ cx: x(last.tick), cy: y(last.volts[id]!), r: "4", fill: color }),
    );
  }
  return h.svg.class("scope-plot").attrs({ viewBox: "0 0 818 269", role: "img",
    "aria-label": source + " and " + trace + " voltage versus time, " + duration(dt * 100) + " per division" }).children(
    ...Array.from({ length: 11 }, (_, i) => h.g.children(
      h.line.attrs({ x1: x(i * 100), x2: x(i * 100), y1: "18", y2: "232", stroke: "#375450" }),
      i % 2 ? null : h.svgText.attrs({ x: x(i * 100), y: "256", "text-anchor": "middle" }).children(duration(dt * i * 100)),
    )),
    ...Array.from({ length: 5 }, (_, i) => {
      const v = low + range * i / 4;
      return h.g.children(
        h.line.attrs({ x1: "68", x2: "788", y1: y(v), y2: y(v), stroke: "#375450" }),
        h.svgText.attrs({ x: "59", y: y(v), dy: "5", "text-anchor": "end" }).children(number(v).length > 7 ? v.toExponential(1) : number(v)),
      );
    }),
    ...(["a", "b"] as const).map(name => h.g.children(
      h.line.attrs({ x1: x(m[name]), x2: x(m[name]), y1: "18", y2: "232", stroke: "#b7d5ce", "stroke-dasharray": "4 5" }),
      h.svgText.attrs({ x: x(m[name]), y: "14", "text-anchor": "middle" }).children(name.toUpperCase()),
    )),
    line(source, "#ffbe69"), line(trace, "#77f2c7"),
    ...[m.a, m.b].map(t => samples[t] ? h.circle.attrs({
      cx: x(t), cy: y(samples[t]!.volts[trace]!), r: "5", fill: "#142d2b", stroke: "#c6ffea", "stroke-width": "2.5",
    }) : null),
  );
}

function display(h: H, circuit: Circuit, m: Screen) {
  circuit = expandNetworks(circuit);
  const compatible = compatibleStep(circuit);
  const steps = [...new Set([compatible ?? idle.dt, ...presetSteps])].sort((a, b) => a - b);
  const source = (circuit.parts.find(p => p.kind === "source" && (p.pulse || p.generator)) ??
    circuit.parts.find(p => p.kind === "source"))?.id ?? "";
  const last = m.samples.at(-1);
  const overloaded = m.samples.find(s => s.overloads?.length);
  const disabled = !!m.error || last?.tick === sweep;
  const btn = (label: string, msg: Control, off = false, style = "") => {
    const button = h.button.class(style).on("click", msg);
    return (off ? button.attr("disabled", "") : button).children(label);
  };
  const option = (value: string | number, label: string) => h.option.attr("value", String(value)).children(label);
  const cursor = (name: "a" | "b") => {
    const tick = m[name];
    const label = "Cursor " + name.toUpperCase();
    return h.label.children(
      h.span.children(label + " · " + duration(tick * m.dt)),
      h.strong.children(voltage(m.samples[tick]?.volts[m.trace])),
      h.input.attrs({ type: "range", min: "0", max: String(sweep), step: "1", "aria-label": label }).value(String(tick))
        .on("input", ({ value }) => Control.Cursor({ name, tick: Number(value) })),
    );
  };
  const a = m.samples[m.a], b = m.samples[m.b];
  return h.div.children(
    h.div.class("row").children(
      h.h2.children("Oscilloscope"), btn("Export samples", Control.Export(), !last), btn("Close", Control.Close()),
    ),
    h.div.class("sweep-options").children(
      h.label.children("Time / div", h.select.attr("aria-label", "Time per division").value(String(m.dt))
        .on("input", ({ value }) => Control.Timebase({ dt: Number(value) }))
        .children(...steps.map(dt => option(dt, duration(dt * 100) + (dt === compatible ? " · Auto" : ""))))),
      h.label.children("Playback", h.select.attr("aria-label", "Playback speed").value(String(m.speed))
        .on("input", ({ value }) => Control.Speed({ speed: Number(value) }))
        .children(...[0.25, 0.5, 1, 2, 4].map(v => option(v, v + "×")))),
      h.label.children("Trace · a − b", h.select.attr("aria-label", "Trace").value(m.trace)
        .on("input", ({ value }) => Control.Trace({ id: value }))
        .children(...circuit.parts.filter(p => p.id !== source || circuit.parts.length === 1)
          .map(p => option(p.id, p.id + " · " + p.kind)))),
    ),
    m.error ? h.div.class("wiring-note").attr("role", "alert").children(m.error,
      compatible === undefined ? " No available scale fits all signals. Try a 20 ms period at 50% duty."
        : m.dt !== compatible && m.error.includes("whole steps") ? " Try the Auto scale." : "") : null,
    !m.error && m.dt * lcRate(circuit) > 0.32 ? h.div.class("wiring-note").attr("role", "status")
      .children("Fast LC oscillations may fall between samples. Choose a shorter time per division to see the waveform.") : null,
    overloaded ? h.div.class("wiring-note").attr("role", "status")
      .children("Current limit exceeded at " + duration(overloaded.time) + " by " + overloaded.overloads!.join(", ") + ". Check series resistance.") : null,
    last ? h.section.class("scope-screen").children(
      h.div.class("legend").children(
        h.span.children(source + "  " + voltage(last.volts[source])),
        h.span.children(m.trace + "  " + voltage(last.volts[m.trace])),
        h.span.children("t = " + duration(last.time)),
      ),
      graph(h, m, source),
      h.div.class("cursor-readings").children(cursor("a"), cursor("b"),
        h.div.children(h.span.children("Δt  " + duration((m.b - m.a) * m.dt)),
          h.strong.children("ΔV  " + voltage(a && b ? b.volts[m.trace]! - a.volts[m.trace]! : undefined))),
      ),
    ) : null,
    h.div.class("row transport").children(
      btn(m.running ? "Pause" : "Run", Control.Run(), disabled, "primary"),
      btn("Step", Control.Step(), disabled), btn("Reset", Control.Reset()),
      ...switched(circuit, m).parts.filter(p => p.kind === "switch").map(p =>
        btn((p.closed ? "Open " : "Close ") + p.id, Control.Toggle({ id: p.id }), disabled)),
      h.span.children("Δt per step  " + duration(m.dt)),
    ),
    h.p.class("scope-help").children(
      last?.tick === sweep ? "Sweep complete. Reset to run again. " : "Cursors read the selected trace as samples arrive. ",
      "Changing the time base resets the sweep. Switch changes apply here only.",
    ),
  );
}

export const Scope = Html.component({
  name: "Oscilloscope", props: Props, model: Screen, message: Control, events: Events,
}).make({
  init: () => idle,
  subscriptions: $ => $.model.running ? [HtmlSubscription.onAnimationFrame(ms => Control.Frame({ ms }))] : [],
  update: ($, msg) => {
    if (msg._tag === "Export") {
      const { dt, samples, switches } = $.model;
      return $.run(Export.make({ text: JSON.stringify({ dt, samples, switches }) }));
    }
    const next = playback($.props.circuit, $.model, msg);
    return msg._tag === "Open" || msg._tag === "Close"
      ? $.set(next).emit(Events.Visible({ open: next.open })) : next;
  },
  view: (h, m) => h.div.class("scope-launch").children(
    h.button.on("click", Control.Open()).children("Open oscilloscope"),
    h.p.children(h.props.circuit.parts.some(p => p.kind === "source" && p.generator)
      ? "The meter uses the DC offset. Watch the generated signal on the scope."
      : "The meter shows steady DC at the high supply level. The scope follows the signal over time."),
    h.dialog.class("scope").modal(m.open).attr("aria-label", "Oscilloscope").on("cancel", Control.Close())
      .children(m.open ? display(h, h.props.circuit, m) : null),
  ),
});
