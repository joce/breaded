import type { Html } from "effect/ui/html";
import { advice } from "./advice.js";
import { pinsOf, type Circuit, type Report } from "./circuit.js";
import type { Point } from "./drawing.js";
import { defaultMeter, measure, type Meter } from "./measure.js";
import { expandNetworks } from "./network.js";
import { probe, type ProbeReading } from "./probe.js";
import { ttl } from "./digital.js";

export function format(value: number) {
  const size = Math.abs(value);
  return size >= 10000 || (size > 0 && size < 0.01) ? value.toExponential(2) : value.toFixed(2);
}

export function scaled(n: number | null, unit: string) {
  return n === null ? "Unavailable" : Number.isFinite(n * 1000) ? format(n * 1000) + " m" + unit : format(n) + " " + unit;
}

function logicProbe<M>(h: Html.H<M>, reading: ProbeReading, step?: number) {
  const { level, drive, basis, volts, reference, point } = reading;
  const states = { "0": "Low", "1": "High", X: "Unknown", Z: "Floating" };
  const sampled = step !== undefined && basis === "logic";
  const value = volts === null ? "" : basis === "ttl" && ttl(Number(format(volts))) !== level
    ? String(volts) : format(volts);
  const detail = basis === "unavailable" ? "Check the red lead and circuit diagnostics."
    : basis === "ttl" ? "TTL estimate · Low up to 0.8 V, high from 2 V. Between them the input is uncertain."
    : level === "Z" ? "No driver sets a level on this connection."
    : level === "X" ? "The signal is uncertain. Check the inputs and drivers."
    : "The red lead reads the signal on this connection.";
  return h.div.class("logic-probe").attr("aria-live", "polite").children(
    h.div.class("row").children(
      h.span.children("Logic probe"),
      h.strong.class("bit bit-" + level).children(level === null ? "Unavailable" : level + " · " + states[level]),
    ),
    sampled ? h.small.children(point + (reference ? " relative to " + reference : "") +
      " · Computer step " + step + ". The meter above shows DC.")
      : reference ? h.small.children(point + " relative to " + reference +
        (volts === null ? "" : " · " + value + " V")) : null,
    h.small.children(detail),
    drive === null ? null : h.small.children(point + (drive === "Z"
      ? " releases the bus (Z)." : " drives " + drive + ".")),
  );
}

export function instruments<M>(
  h: Html.H<M>, circuit: Circuit, report: Report, points: Readonly<Record<string, string>>,
  meter: Meter, selected: string, change: (next: Meter) => M, step?: number,
) {
  const { red, black, branch, open, picking } = meter;
  const set = (patch: Partial<Meter>) => change({ ...meter, picking: "", ...patch });
  const heading = h.div.class("row").children(
    h.h2.children("Inspector"),
    circuit.parts.length || open ? h.button.class("meter-toggle").attr("aria-pressed", open ? "true" : "false")
      .on("click", !open && !red ? change(defaultMeter(circuit, selected)) : set({ open: !open })).children("Multimeter") : null,
  );
  if (!open) return heading;
  const ids = expandNetworks(circuit).parts.filter(p => p.kind !== "ic").map(p => p.id);
  const options = [...new Set([...circuit.parts.flatMap(pinsOf), ...Object.keys(points)])];
  const npn = circuit.parts.some(p => p.id === branch && p.kind === "npn");
  const select = (name: string, key: "red" | "black" | "branch", items: string[]) => {
    const id = meter[key];
    const option = (value: string, text: string) => h.option.attr("value", value).children(text);
    return h.select.attr("aria-label", name).value(id)
      .on("input", ({ value }) => set({ [key]: value })).children(
        items.includes(id) ? null : option(id, id + " (missing)"),
        ...items.map(item => option(item, item)),
      );
  };
  const lead = (key: "red" | "black", name: string) => h.div.class("row").children(
    h.button.class("pick-" + key).attrs({
      "aria-label": "Pick " + key, title: "Choose the " + key + " lead on the canvas", "aria-pressed": picking === key ? "true" : "false",
    }).on("click", set({ picking: picking === key ? "" : key })).children(name),
    select(name, key, options),
  );
  const { volts, amps, watts } = measure(circuit, report, red, black, branch, points);
  return h.div.children(
    heading,
    h.section.class("meter multimeter").children(
      h.div.class("row").children(h.span.children("Red − black"), h.button.on("click", set({ red: black, black: red })).children("Swap leads")),
      h.output.attr("aria-label", "Voltage difference").children(volts === null ? "Unavailable" : format(volts) + " V"),
      lead("red", "Red (+)"), lead("black", "Black (−)"),
      h.small.children(picking ? "Pick " + picking + " on the canvas. Esc cancels." : "Click a lead to place it on the canvas."),
      logicProbe(h, probe(circuit, report, red, points), step),
      h.div.class("branch").attr("aria-live", "polite").children(
        h.div.class("row").children(h.span.children("Branch"), select("Branch", "branch", ids)),
        h.div.class("row").children(h.span.children(npn ? "Collector" : "a → b"), h.strong.children(scaled(amps, "A"))),
        npn ? h.div.class("row").children(h.span.children("Base"),
          h.strong.children(scaled(report.measurements?.amps[branch + ".base"] ?? null, "A"))) : null,
        h.div.class("row").children(h.span.children(watts === null ? "Power" : watts < 0 ? "Delivered" : "Absorbed"),
          h.strong.children(scaled(watts, "W"))),
        volts === null || amps === null || watts === null
          ? h.small.children("Check for a missing part, a floating point or a wiring fault.") : null,
      ),
    ),
  );
}

export function probes<M>(h: Html.H<M>, meter: Meter, position: (id: string) => Point | undefined) {
  if (!meter.open) return null;
  const red = position(meter.red), black = position(meter.black);
  const shared = red && black && red.x === black.x && red.y === black.y;
  return h.g.attr("pointer-events", "none").children(...(["red", "black"] as const).map(lead => {
    const p = lead === "red" ? red : black;
    if (!p) return null;
    const color = lead === "red" ? "#c82c36" : "#1a2530";
    const dx = shared ? (lead === "red" ? -5 : 5) : 0;
    return h.g.attr("transform", "translate(" + p.x + " " + p.y + ")").children(
      h.circle.attrs({ cx: String(dx), r: shared ? "6" : "9", fill: color, stroke: "white", "stroke-width": "1.5" }),
      h.svgText.attrs({ x: String(dx), y: shared ? "3" : "5", "text-anchor": "middle", fill: "white", "font-weight": "700", "font-size": shared ? "10" : "16" })
        .children(lead === "red" ? "+" : "−"),
    );
  }));
}

export function troubleshooting<M>(h: Html.H<M>, circuit: Circuit, report: Report, locate: (id: string) => M) {
  return advice(circuit, report).map(({ title, message, parts }) =>
    h.div.class("wiring-note").attr("role", "status").children(
      h.strong.children(title), h.p.children(message),
      ...parts.map(id => h.button.on("click", locate(id)).children("Locate " + id)),
    ));
}
