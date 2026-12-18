import { Effect, Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html, HtmlFiles } from "effect/ui/html";
import { capture, Edge, matches, readWord, signals, transition, words } from "./bus.js";
import { Device, type Circuit, type Report } from "./circuit.js";
import { logicTrace, type LogicFrame } from "./digital.js";
import { isDataPart, isDisplay, isPair, ls00Gates, packagePins, partNumber, type IC } from "./packages.js";
import { isMemory } from "./memory.js";
import { capacitorVoltage, timing, type Timer } from "./timer.js";
import { segmentDisplay } from "./segment-art.js";

const meanings = { "0": "Low", "1": "High", X: "Unknown", Z: "Floating" };
export function pinout<M>(h: Html.H<M>, part: IC, report: Report, holes?: readonly string[], links?: Readonly<Record<string, string>>) {
  const pins = packagePins(part);
  const passive = typeof part.chip !== "string" && part.chip.model.kind === "network";
  function contact(i: number) {
    const p = pins[i]!;
    const pin = part.id + "." + p.number;
    // An NC pin is open inside the package but can still sit on a powered strip.
    const volts = passive ? report.measurements?.volts[links?.[pin] ?? "@" + pin] : undefined;
    const value = p.role === "analog" ? undefined : report.logic?.pins[part.id + "." + p.number];
    const drive = report.logic?.drives?.[part.id + "." + p.number];
    const title = p.role === "analog" ? "Analog voltage" : value ? meanings[value] +
      (drive ? " · Pin drive " + meanings[drive] : "") : "Unavailable";
    return h.div.children(
      h.span.children(String(p.number)), h.strong.attr("title", p.name).children(p.name),
      passive ? h.span.class("pin-volts").children(volts === undefined ? "—" : Number(volts.toPrecision(4)) + " V")
        : h.span.class("bit bit-" + value).attr("title", title).children(value ?? "—"),
      holes ? h.small.children(holes[i]) : null,
    );
  }
  return h.section.class("pinout").attr("aria-label", part.id + " pinout").children(
    h.strong.children(part.id + " · " + partNumber(part)),
    h.div.class("chip-grid").children(...pins.slice(0, pins.length / 2).flatMap((_, i) => [contact(i), contact(pins.length - 1 - i)])),
    h.small.children(passive ? "Pin voltages relative to the supply return." : "0 low · 1 high · X unknown · Z floating"),
    part.chip === "NE555" ? h.div.children("Pins 2, 5, 6 and 7 carry analog voltages. Open the analyzer to follow the capacitor.") : null,
  );
}

const Events = UiSchema.TaggedEnum({ Visible: { open: Schema.Boolean } });
const Props = Schema.Struct({ circuit: Schema.Struct({
  parts: Schema.Array(Device), connections: Schema.Record(Schema.String, Schema.String), selection: Schema.NullOr(Schema.String),
}) });
const State = Schema.Struct({
  open: Schema.Boolean, group: Schema.Int, cursor: Schema.Int, until: Schema.Int,
  trigger: Schema.String, edge: Edge,
  source: Schema.Int, target: Schema.String, count: Schema.Int, bounce: Schema.Boolean, debounce: Schema.Boolean,
});
type State = typeof State.Type;
const Event = UiSchema.TaggedEnum({
  Trigger: { pin: Schema.String }, Edge: { edge: Edge }, Export: {},
  Open: {}, Close: {}, Group: { group: Schema.Int }, Window: { until: Schema.Int }, Seek: { cursor: Schema.Int },
  Mode: { target: Schema.String }, Pulse: {}, Clear: {}, Bounce: {}, Debounce: {},
});
type H = Html.H<typeof Event.Type>;

const ms = 1_000_000;
const slot = 20 * ms;
const windows = [40, 100, 200, 1000, 10000, 100000, ms, 10 * ms, 50 * ms, 200 * ms, 1000 * ms, 5000 * ms, 10000 * ms, 60000 * ms, 600000 * ms];
const duration = (ns: number) => ns >= 1000 * ms ? ns / 1e9 + " s" : ns >= ms ? ns / ms + " ms"
  : ns >= 1000 ? ns / 1000 + " µs" : ns + " ns";
const hasTimer = (c: Circuit) => c.parts.some(p => p.kind === "ic" && p.chip === "NE555");
const hasPairs = (c: Circuit) => c.parts.some(p => p.kind === "ic" && isPair(p.chip));
const hasWords = (chip: IC["chip"]) => isDataPart(chip) || isMemory(chip) ||
  (typeof chip !== "string" && chip.model.kind === "machine" && chip.model.initial.length <= 8);
const hasBus = (c: Circuit) => c.parts.some(p => p.kind === "ic" && hasWords(p.chip));

function sweep({ target, count, bounce, debounce, until }: State) {
  const manual = target ? { target, bounce, debounce, presses: Array.from({ length: count }, (_, i) => ms + i * slot) } : undefined;
  return { until: target ? Math.max(count, 1) * slot : until, manual };
}

const ExportTrace = Command.make("ExportLogicTrace", { args: { props: Props, state: State } }, ({ props, state }) =>
  Effect.gen(function* () {
    const { until, manual } = sweep(state);
    const trace = logicTrace(props.circuit, until, manual);
    const data = state.trigger ? capture(props.circuit, trace, state.trigger, state.edge) : trace;
    yield* HtmlFiles.download(new File([JSON.stringify(data)], "breaded-trace.json", { type: "application/json" }));
    return Component.noop;
  }));

function capacitor(h: H, timer: Timer, frames: LogicFrame[], until: number, cursor: number, x: (time: number) => number) {
  const y = (volts: number) => (102 - 90 * volts / timer.volts).toFixed(2);
  const at = (time: number) => x(time).toFixed(2) + " " + y(capacitorVoltage(timer, time));
  // Include the exact clock transitions as well as pixel samples, so the
  // plotted voltage reaches each threshold even on a narrow discharge.
  const times = Array.from({ length: 641 }, (_, i) => until * i / 640);
  const pin = timer.id + ".3";
  for (const [i, frame] of frames.entries()) {
    if (i && frame.pins[pin] !== frames[i - 1]!.pins[pin]) times.push(frame.time);
  }
  const curve = "M" + times.sort((a, b) => a - b).map(at).join("L");
  return h.g.children(
    h.svgText.attrs({ x: "4", y: "16", "font-size": "15" }).children("Capacitor"),
    ...[2, 1].map(n => {
      const v = timer.volts * n / 3;
      return h.g.children(
        h.svgText.attrs({ x: "4", y: y(v), dy: "5" }).children(v.toFixed(2) + " V"),
        h.path.attrs({ d: "M112 " + y(v) + "H752", stroke: "#64867c", "stroke-dasharray": "4 4" }),
      );
    }),
    h.path.attrs({ d: curve, fill: "none", stroke: "#79edc5", "stroke-width": "2.5", "stroke-linejoin": "round" }),
    h.circle.attrs({ cx: String(x(cursor)), cy: y(capacitorVoltage(timer, cursor)), fill: "#79edc5", r: "5" }),
  );
}

function plot(h: H, frames: LogicFrame[], pins: string[], until: number, cursor: number, timer?: Timer, labels?: Map<string, string>) {
  const x = (time: number) => 112 + 640 * time / until;
  const width = until / 4;
  const offset = timer ? 110 : 0;
  const spacing = pins.length > 5 ? 40 : 64;
  const height = pins.length * spacing + offset;
  return h.svg.attrs({ class: "scope-plot", viewBox: "0 0 800 " + (height + 40), "aria-label": "Pin levels over time" }).children(
    ...[0, 1, 2, 3, 4].map(i => h.g.attr("transform", "translate(" + x(i * width) + " 0)").children(
      h.path.attrs({ d: "M0 10V" + height, stroke: "#45615a", "stroke-dasharray": "4 5" }),
      h.svgText.attrs({ y: String(height + 25), "text-anchor": "middle" }).children(duration(i * width)),
    )),
    timer ? capacitor(h, timer, frames, until, cursor, x) : null,
    ...pins.map((pin, row) => {
      const color = row === pins.length - 1 ? "#ffbf68" : "#79edc5";
      const y = (value: string) => value === "0" ? spacing - 12 : value === "1" ? 10 : spacing / 2;
      const steps = frames.filter((f, i) => i === 0 || f.pins[pin] !== frames[i - 1]!.pins[pin]);
      const label = labels?.get(pin) ?? pin;
      return h.g.attr("transform", "translate(0 " + (row * spacing + 10 + offset) + ")").children(
        h.svgText.attrs({ x: "4", y: "30", fill: color, "font-size": "17" }).children(label.length > 9 ? "…" + label.slice(-8) : label),
        ...steps.map(({ time, pins }, i) => {
          const value = pins[pin]!, left = x(time), right = x(steps[i + 1]?.time ?? until);
          const prev = steps[i - 1]?.pins[pin] ?? value;
          return h.g.children(
            value === "X" ? h.rect.attrs({ x: String(left), y: "10", width: String(right - left), height: String(spacing - 22), fill: "#ad5056" }) : null,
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

function clockControls(h: H, state: State, target: string, reset: boolean) {
  const manual = !!state.target;
  const toggle = (label: string, on: boolean, event: typeof Event.Type) =>
    h.button.attr("aria-pressed", on ? "true" : "false").on("click", event).children(label);
  const pulse = h.button.class("primary").on("click", Event.Pulse());
  const clear = h.button.on("click", Event.Clear());
  return h.div.class("clock-tools").children(
    h.strong.children(target + ".3"),
    h.div.class("clock-mode").children(
      toggle("Oscillator", !manual, Event.Mode({ target: "" })),
      toggle("Manual", manual, Event.Mode({ target })),
    ),
    manual ? h.div.class("clock-actions").children(
      (reset || state.count >= 50 ? pulse.attr("disabled", "") : pulse).children("Send pulse"),
      (state.count ? clear : clear.attr("disabled", "")).children("Clear pulses"),
      toggle("Switch bounce", state.bounce, Event.Bounce()),
      toggle("Debounce", state.debounce, Event.Debounce()),
    ) : null,
  );
}

function readings(h: H, frames: LogicFrame[], clock: Timer, manual: boolean) {
  const pin = clock.id + ".3";
  const edges = frames.filter((f, i) => i && f.pins[pin] !== frames[i - 1]!.pins[pin]);
  const note = (value: string) => h.div.class("clock-stats").children(value);
  if (clock.reset) return note(clock.id + ".4 holds RESET low. Connect it to VCC to enable the clock.");
  if (frames.some(f => f.pins[pin] !== "1" && f.pins[pin] !== "0")) {
    return note("Can't measure " + pin + " while its signal is unknown.");
  }
  const rises = edges.filter(f => f.pins[pin] === "1");
  if (manual) return note(pin + " · " + rises.length + (rises.length === 1 ? " rising edge" : " rising edges"));
  // The capacitor may start discharged. Only measure a full rising-edge
  // to rising-edge cycle, never the initial high interval.
  const [first, next] = rises;
  const fall = first && edges.find(f => f.time > first.time);
  if (!first || !next || !fall) return note("Increase the time span to capture two rising edges.");
  const period = next.time - first.time;
  const duty = 100 * (fall.time - first.time) / period;
  return h.div.class("clock-stats").children(
    h.span.children("Period ", h.strong.children(duration(Number(period.toPrecision(5))))),
    h.span.children("High ", h.strong.children(duty.toFixed(2) + "%")),
    h.span.children("Frequency ", h.strong.children(Number((1e9 / period).toPrecision(5)) + " Hz")),
  );
}

function display(h: H, circuit: Circuit, state: State) {
  const { cursor, target, count, trigger, edge } = state;
  const { until, manual } = sweep(state);
  const chips = circuit.parts.filter(p => p.kind === "ic").filter(p => typeof p.chip === "string" || p.chip.model.kind !== "network");
  const clocks = chips.filter(p => p.chip === "NE555");
  const timed = clocks.length || hasPairs(circuit);
  const groups = chips.filter(p => p.chip !== "NE555").flatMap(p => {
    const pin = (n: number) => p.id + "." + n;
    if (typeof p.chip !== "string" && hasWords(p.chip)) return [
      { label: p.id + " · Inputs", pins: packagePins(p).filter(c => c.role === "input").map(c => pin(c.number)) },
      ...words(p),
    ];
    if (isMemory(p.chip)) return [...words(p), { label: p.id + " · Controls", pins: [9, 10, 11, 21].map(pin) }];
    if (isDataPart(p.chip)) {
      const controls = p.chip === "74LS173A" ? [7, 15, 9, 10, 1, 2] : p.chip === "74LS245" ? [19, 1] : [7, 9];
      return [...words(p), { label: p.id + (p.chip === "74LS283" ? " · Carry" : " · Controls"), pins: controls.map(pin) }];
    }
    if (isPair(p.chip)) return [
      { label: p.id + " · Clock and carry", pins: [1, 2, 3, 4].map(pin) },
      { label: p.id + " · Units", pins: [1, 9, 8, 6, 5].map(pin) },
      { label: p.id + " · Tens", pins: [1, 13, 12, 11, 10].map(pin) },
    ];
    if (p.chip === "BCD10") return [
      { label: p.id + " · Clock and BCD", pins: [1, 6, 7, 8, 9].map(pin) },
      { label: p.id + " · Reset and carry", pins: [1, 2, 3, 4].map(pin) },
    ];
    if (isDisplay(p.chip)) {
      const groups = [
        { label: p.id + " · Segments a–d", pins: [7, 6, 4, 2].map(pin) },
        { label: p.id + " · Segments e–g and point", pins: [1, 9, 10, 5].map(pin) },
      ];
      const extra = packagePins(p).filter(c => c.role === "segment" && c.number > 10);
      for (let i = 0; i < extra.length; i += 5) {
        const bars = extra.slice(i, i + 5);
        groups.push({ label: p.id + " · Segments " + bars.map(b => b.name).join(" "), pins: bars.map(b => pin(b.number)) });
      }
      return groups;
    }
    if (p.chip === "74LS00") return ls00Gates.map((numbers, i) => ({
      label: p.id + " · NAND " + (i + 1), pins: numbers.map(pin),
    }));
    const contacts = packagePins(p);
    const inputs = contacts.filter(c => c.role === "input").map(c => pin(c.number));
    return contacts.filter(c => c.role === "output").map(c => ({
      label: p.id + " · " + c.name, pins: [...inputs, pin(c.number)],
    }));
  });
  groups.unshift(...clocks.map(p => ({ label: p.id + " · 555 OUT", pins: [p.id + ".3"] })));
  const { pins } = groups[state.group] ?? groups[0]!;
  const owner = chips.find(p => p.id === pins[0]?.split(".")[0]);
  const buses = owner ? words(owner) : [];
  const channels = signals(circuit);
  const labels = new Map(channels.map(s => [s.pin, s.name]));
  const selected = clocks[state.group]?.id;
  const source = clocks[state.source]?.id;
  const option = (n: number, label: string) => h.option.attr("value", String(n)).children(label);
  const controls = h.div.class("row").children(
    h.h2.children("Logic analyzer"), h.button.on("click", Event.Close()).children("Close"),
  );
  const window = h.div.class("logic-options").children(
    h.label.children("Signals", h.select.attr("aria-label", "Signals").value(String(state.group))
      .on("input", ({ value }) => Event.Group({ group: Number(value) })).children(...groups.map((g, i) => option(i, g.label)))),
    target ? h.div.class("clock-history").children(
      h.strong.children(count + (count === 1 ? " press" : " presses") + " · " + duration(until)),
      count >= 50 ? "Clear pulses to start over." : "Each press adds 20 ms.",
    ) : h.label.children("Time span", h.select.attr("aria-label", "Time span").value(String(until))
      .on("input", ({ value }) => Event.Window({ until: Number(value) }))
      .children(...windows.map(n => option(n, timed ? duration(n) : n.toLocaleString("en") + " ns")))),
  );
  try {
    const { frames, diagnostics, timers } = logicTrace(circuit, until, manual);
    const clock = timers.find(t => t.id === source);
    const oscillator = selected !== target ? timers.find(t => t.id === selected) : undefined;
    const crowded = oscillator && !oscillator.reset && until > 40 * timing(oscillator).period;
    const cap = crowded ? undefined : oscillator;
    const index = frames.findLastIndex(f => f.time <= cursor);
    const active = frames[index]!;
    const hits = matches(frames, trigger, edge);
    const prior = frames[index - 1];
    const changesAtCursor = !prior || active.time !== cursor ? [] : [...new Set([trigger, ...pins])].flatMap(pin => {
      const before = prior.pins[pin], after = active.pins[pin];
      if (!before || !after || before === after) return [];
      const change = transition(before, after);
      return [pin + " " + (labels.get(pin) ?? "") + " " +
        (change === "rising" ? "↑" : change === "falling" ? "↓" : before + "→" + after)];
    });
    const screens = Object.entries(active.displays ?? {});
    const nextDigit = screens.length ? frames.find(frame => frame.time > cursor && screens.some(([id, screen]) =>
      screen.lit !== frame.displays?.[id]?.lit)) : undefined;
    const changes = frames.filter((f, i) => i === 0 || pins.some(pin => f.pins[pin] !== frames[i - 1]!.pins[pin]));
    function step(label: string, frame?: LogicFrame) {
      const button = h.button.on("click", Event.Seek({ cursor: frame?.time ?? cursor }));
      return (frame ? button : button.attr("disabled", "")).children(label);
    }
    const data = owner && hasWords(owner.chip);
    const transport = h.div.class("row transport").children(
      step("Previous edge", changes.findLast(f => f.time < cursor)),
      step("Next edge", changes.find(f => f.time > cursor)),
      data ? h.span.children(duration(cursor)) : null,
    );
    return h.div.children(controls, window,
      clock ? clockControls(h, state, clock.id, clock.reset) : null,
      trigger ? h.div.class("trigger-tools").children(
        h.select.attr("aria-label", "Trigger pin").value(trigger)
          .on("input", ({ value }) => Event.Trigger({ pin: value }))
          .children(...channels.map(({ pin, name }) => h.option.attr("value", pin).children(pin + " · " + name))),
        h.select.attr("aria-label", "Trigger edge").value(edge)
          .on("input", ({ value }) => Event.Edge({ edge: value === "rising" ? "rising" : value === "falling" ? "falling" : "change" }))
          .children(...(["rising", "falling", "change"] as const).map((key, i) =>
            h.option.attr("value", key).children(["↑ Rising", "↓ Falling", "Any change"][i]!))),
        step("Previous trigger", hits.findLast(f => f.time < cursor)),
        step("Next trigger", hits.find(f => f.time > cursor)),
        h.button.on("click", Event.Export()).children("Export trace"),
      ) : null,
      data ? transport : null,
      h.section.class("scope-screen").children(
        buses.length ? h.div.class("bus-values").children(...buses.map(word => {
          const { binary, hex, drive } = readWord(word, active);
          return h.div.children(h.span.children(word.label), h.strong.children(hex ?? "—"), h.span.children(binary),
            drive !== undefined ? h.small.children("Drive " + drive) : null);
        })) : null,
        screens.length ? h.div.class("display-row").attr("aria-live", "polite").children(
          ...screens.map(([id, s]) => h.div.class("display-reading").children(
            h.svg.attrs({ viewBox: "-32 -48 64 96", width: "46", height: "69" }).children(segmentDisplay(h, s.size ?? 7, s.lit)),
            h.div.children(h.strong.children(id + " · " + (s.hex ?? s.digit ?? (s.lit ? s.size ? "Pattern" : "Partial" : "Blank"))),
              h.div.children(s.lit || "All off")),
          )),
          step("Next digit", nextDigit),
        ) : null,
        plot(h, frames, pins, until, cursor, cap, data ? labels : undefined),
        h.input.attrs({ type: "range", min: "0", max: String(until), step: "1", "aria-label": "Logic cursor" }).value(String(cursor))
          .on("input", ({ value }) => Event.Seek({ cursor: Number(value) })),
        h.div.class("logic-values").attr("aria-live", "polite").children(
          h.strong.children(timed ? duration(cursor) : cursor + " ns"),
          cap ? h.span.children("Capacitor · " + capacitorVoltage(cap, cursor).toFixed(3) + " V") : null,
          ...pins.map(pin => h.span.children(pin + " · " + active.pins[pin])),
        ),
        trigger ? h.div.class("edge-note").children(
          h.strong.children(hits.length + (hits.length === 1 ? " trigger" : " triggers")),
          changesAtCursor.join("  ·  "),
        ) : null,
        clock && (manual || selected) ? readings(h, frames, clock, !!manual) : null,
      ),
      data ? null : transport,
      h.p.class("scope-help").children(manual
        ? "A 10 ms button press replaces the clock on " + target + ".3 in this trace. Bounce repeats a contact. Debounce waits for 3 ms of stability. Changing either replays all presses."
        : crowded ? "Shorten the time span to see the capacitor waveform."
        : oscillator ? "The capacitor charges while OUT is high and discharges while it’s low. Period and high time exclude the first charge."
        : buses.length && owner && hasWords(owner.chip) ? "Next trigger follows the chosen pin. Next edge follows the plotted lines. Drive shows what a chip puts on its pins. Z releases the line and X means the bit is unknown."
        : screens.length ? "Next digit follows changes on the display. Next edge follows the selected pins. Segment traces show the signals before each resistor."
        : "The last line is the output. Step between changes to measure its delay. X means unknown and Z means floating."),
      ...diagnostics.slice(0, 8).map(d => h.p.class("wiring-note").children(d.message)),
    );
  } catch (error) {
    return h.div.children(controls, window, target ? clockControls(h, state, target, true) : null,
      h.p.class("wiring-note").attr("role", "alert")
      .children(error instanceof Error ? error.message : "Trace unavailable."));
  }
}

export const Analyzer = Html.component({
  name: "LogicAnalyzer", props: Props, model: State, message: Event, events: Events,
}).make({
  init: () => ({ open: false, group: 0, cursor: 0, until: 200, source: 0, target: "", count: 0, bounce: false, debounce: false,
    trigger: "", edge: "rising" as const }),
  update: ($, e) => {
    switch (e._tag) {
      case "Trigger": return { ...$.model, trigger: e.pin };
      case "Edge": return { ...$.model, edge: e.edge };
      case "Export": return $.run(ExportTrace.make({ props: $.props, state: $.model }));
      case "Close": case "Open": {
        const open = e._tag === "Open";
        const until = hasTimer($.props.circuit) ? (open ? 200 * ms : 200)
          : hasPairs($.props.circuit) ? (open ? 10000 * ms : 200)
          : hasBus($.props.circuit) ? (open ? 1000 : 200) : $.model.until;
        const channels = signals($.props.circuit);
        const trigger = (channels.find(p => p.name === "CLK" || p.name === "OUT") ?? channels[0])?.pin ?? "";
        return $.set({ ...$.model, open, cursor: 0, group: 0, source: 0, target: "", count: 0, until, trigger,
          edge: "rising" }).emit(Events.Visible({ open }));
      }
      case "Mode": return e.target === $.model.target ? $.model : { ...$.model, target: e.target, cursor: 0, count: 0 };
      case "Pulse": {
        // Inspect the settled digit after release bounce. With no display,
        // park inside the pulse so the active clock level is easy to see.
        const digit = $.props.circuit.parts.some(p => p.kind === "ic" && isDisplay(p.chip));
        return { ...$.model, cursor: $.model.count * slot + (digit ? 18 : 8) * ms, count: $.model.count + 1 };
      }
      case "Clear": return { ...$.model, count: 0, cursor: 0 };
      case "Bounce": return { ...$.model, bounce: !$.model.bounce };
      case "Debounce": return { ...$.model, debounce: !$.model.debounce };
      case "Group": {
        // Selecting a clock routes the manual instrument to it. Probing
        // downstream gates leaves the last selected clock in control.
        const clock = $.props.circuit.parts.filter(p => p.kind === "ic" && p.chip === "NE555")[e.group];
        return { ...$.model, group: e.group, source: clock ? e.group : $.model.source,
          target: $.model.target && clock ? clock.id : $.model.target };
      }
      case "Window": return { ...$.model, until: e.until, cursor: 0 };
      case "Seek": return { ...$.model, cursor: e.cursor };
    }
  },
  view: (h, m) => h.div.class("scope-launch").children(
    h.button.on("click", Event.Open()).children("Open logic analyzer"),
    h.p.children(hasTimer(h.props.circuit)
      ? "Measure the clock or send a single pulse. The meter shows startup values."
      : "Step through signal changes. The meter holds each pulse at its starting voltage."),
    h.dialog.class("scope").modal(m.open).attr("aria-label", "Logic analyzer").on("cancel", Event.Close())
      .children(m.open ? display(h, h.props.circuit, m) : null),
  ),
});
