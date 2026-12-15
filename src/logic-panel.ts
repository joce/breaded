import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Device, type Circuit, type Report } from "./circuit.js";
import { logicTrace, type LogicFrame } from "./digital.js";
import { ls00Gates, packagePins, partNumber, type IC } from "./packages.js";

const meanings = { "0": "Low", "1": "High", X: "Unknown", Z: "Floating" };
export function pinout<M>(h: Html.H<M>, part: IC, report: Report, holes?: readonly string[]) {
  const pins = packagePins(part);
  function contact(i: number) {
    const p = pins[i]!;
    const value = report.logic?.pins[part.id + "." + p.number];
    return h.div.children(
      h.span.children(String(p.number)), h.strong.attr("title", p.name).children(p.name),
      h.span.class("bit bit-" + value).attr("title", value ? meanings[value] : "Unavailable").children(value ?? "—"),
      holes ? h.small.children(holes[i]) : null,
    );
  }
  return h.section.class("pinout").attr("aria-label", part.id + " pinout").children(
    h.strong.children(part.id + " · " + partNumber(part)),
    h.div.class("chip-grid").children(...pins.slice(0, pins.length / 2).flatMap((_, i) => [contact(i), contact(pins.length - 1 - i)])),
    h.small.children("0 low · 1 high · X unknown · Z floating"),
  );
}

const Events = UiSchema.TaggedEnum({ Visible: { open: Schema.Boolean } });
const Props = Schema.Struct({ circuit: Schema.Struct({
  parts: Schema.Array(Device), connections: Schema.Record(Schema.String, Schema.String), selection: Schema.NullOr(Schema.String),
}) });
const State = Schema.Struct({ open: Schema.Boolean, group: Schema.Int, cursor: Schema.Int, until: Schema.Int });
type State = typeof State.Type;
const Event = UiSchema.TaggedEnum({
  Open: {}, Close: {}, Group: { group: Schema.Int }, Window: { until: Schema.Int }, Seek: { cursor: Schema.Int },
});
type H = Html.H<typeof Event.Type>;

function plot(h: H, frames: LogicFrame[], pins: string[], until: number, cursor: number) {
  const x = (time: number) => 112 + 640 * time / until;
  const width = until / 4;
  const height = pins.length * 70;
  return h.svg.attrs({ class: "scope-plot", viewBox: "0 0 800 " + (height + 40), "aria-label": "Pin levels over time" }).children(
    ...[0, 1, 2, 3, 4].map(i => h.g.attr("transform", "translate(" + x(i * width) + " 0)").children(
      h.path.attrs({ d: "M0 10V" + height, stroke: "#45615a", "stroke-dasharray": "4 5" }),
      h.svgText.attrs({ y: String(height + 25), "text-anchor": "middle" }).children(i * width + " ns"),
    )),
    ...pins.map((pin, row) => {
      const color = row === pins.length - 1 ? "#ffbf68" : "#79edc5";
      const y = (value: string) => value === "0" ? 44 : value === "1" ? 10 : 27;
      const steps = frames.filter((f, i) => i === 0 || f.pins[pin] !== frames[i - 1]!.pins[pin]);
      return h.g.attr("transform", "translate(0 " + (row * 70 + 10) + ")").children(
        h.svgText.attrs({ x: "4", y: "32", fill: color, "font-size": "17" }).children(pin.length > 9 ? "…" + pin.slice(-8) : pin),
        ...steps.map(({ time, pins }, i) => {
          const value = pins[pin]!, left = x(time), right = x(steps[i + 1]?.time ?? until);
          const prev = steps[i - 1]?.pins[pin] ?? value;
          return h.g.children(
            value === "X" ? h.rect.attrs({ x: String(left), y: "10", width: String(right - left), height: "34", fill: "#ad5056" }) : null,
            h.path.attrs({ d: "M" + left + " " + y(prev) + "V" + y(value) + "H" + right,
              fill: "none", stroke: value === "Z" ? "#bdcce4" : color, "stroke-width": "3",
              "stroke-dasharray": value === "Z" ? "6 5" : "none" }),
            right - left > 32 ? h.svgText.attrs({ x: String((left + right) / 2), y: "7", fill: color,
              "text-anchor": "middle", "font-size": "13" }).children(value) : null,
          );
        }),
      );
    }),
    h.path.attrs({ d: "M" + x(cursor) + " 4V" + height, stroke: "white", "stroke-width": "2" }),
  );
}

function display(h: H, circuit: Circuit, state: State) {
  const { cursor, until } = state;
  const groups = circuit.parts.filter(p => p.kind === "ic").flatMap(p => {
    const pin = (n: number) => p.id + "." + n;
    if (p.chip === "74LS00") return ls00Gates.map((numbers, i) => ({
      label: p.id + " · NAND " + (i + 1), pins: numbers.map(pin),
    }));
    const contacts = packagePins(p);
    const inputs = contacts.filter(c => c.role === "input").map(c => pin(c.number));
    return contacts.filter(c => c.role === "output").map(c => ({
      label: p.id + " · " + c.name, pins: [...inputs, pin(c.number)],
    }));
  });
  const { pins } = groups[state.group]!;
  const option = (n: number, label: string) => h.option.attr("value", String(n)).children(label);
  const controls = h.div.class("row").children(
    h.h2.children("Logic analyzer"), h.button.on("click", Event.Close()).children("Close"),
  );
  const window = h.div.class("logic-options").children(
    h.label.children("Signals", h.select.attr("aria-label", "Signals").value(String(state.group))
      .on("input", ({ value }) => Event.Group({ group: Number(value) })).children(...groups.map((g, i) => option(i, g.label)))),
    h.label.children("Time span", h.select.attr("aria-label", "Time span").value(String(until))
      .on("input", ({ value }) => Event.Window({ until: Number(value) }))
      .children(...[40, 100, 200, 1000, 10000, 1000000, 1000000000].map(n => option(n, n.toLocaleString("en") + " ns")))),
  );
  try {
    const { frames, diagnostics } = logicTrace(circuit, until);
    const active = frames.findLast(f => f.time <= cursor)!;
    const changes = frames.filter((f, i) => i === 0 || pins.some(pin => f.pins[pin] !== frames[i - 1]!.pins[pin]));
    function step(label: string, frame?: LogicFrame) {
      const button = h.button.on("click", Event.Seek({ cursor: frame?.time ?? cursor }));
      return (frame ? button : button.attr("disabled", "")).children(label);
    }
    return h.div.children(controls, window,
      h.section.class("scope-screen").children(
        plot(h, frames, pins, until, cursor),
        h.input.attrs({ type: "range", min: "0", max: String(until), step: "1", "aria-label": "Logic cursor" }).value(String(cursor))
          .on("input", ({ value }) => Event.Seek({ cursor: Number(value) })),
        h.div.class("logic-values").attr("aria-live", "polite").children(
          h.strong.children(cursor + " ns"), ...pins.map(pin => h.span.children(pin + " · " + active.pins[pin])),
        ),
      ),
      h.div.class("row transport").children(
        step("Previous edge", changes.findLast(f => f.time < cursor)),
        step("Next edge", changes.find(f => f.time > cursor)),
      ),
      h.p.class("scope-help").children("The last line is the output. Step between changes to measure its delay. X means unknown and Z means floating."),
      ...diagnostics.slice(0, 8).map(d => h.p.class("wiring-note").children(d.message)),
    );
  } catch (error) {
    return h.div.children(controls, window, h.p.class("wiring-note").attr("role", "alert")
      .children(error instanceof Error ? error.message : "Trace unavailable."));
  }
}

export const Analyzer = Html.component({
  name: "LogicAnalyzer", props: Props, model: State, message: Event, events: Events,
}).make({
  init: () => ({ open: false, group: 0, cursor: 0, until: 200 }),
  update: ($, e) => {
    switch (e._tag) {
      case "Close": case "Open": {
        const open = e._tag === "Open";
        return $.set({ ...$.model, open, cursor: 0, group: 0 }).emit(Events.Visible({ open }));
      }
      case "Group": return { ...$.model, group: e.group };
      case "Window": return { ...$.model, until: e.until, cursor: 0 };
      case "Seek": return { ...$.model, cursor: e.cursor };
    }
  },
  view: (h, m) => h.div.class("scope-launch").children(
    h.button.on("click", Event.Open()).children("Open logic analyzer"),
    h.p.children("Step through signal changes. The meter holds pulse sources high."),
    h.dialog.class("scope").modal(m.open).attr("aria-label", "Logic analyzer").on("cancel", Event.Close())
      .children(m.open ? display(h, h.props.circuit, m) : null),
  ),
});
