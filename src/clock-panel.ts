import type { Html } from "effect/ui/html";
import type { Circuit, Report } from "./circuit.js";
import { advanceClock, invalidClockTime, isClock } from "./clock.js";
import { sevenSegment } from "./segment-art.js";
import { clockFace } from "./timepiece.js";
import { Act, type Workbench } from "./workbench.js";

// Magnify the actual display modules from left to right, including blanks,
// partial digits and swapped connections. Never paint the counter values here.
export function clockPanel(h: Html.H<Act>, m: Workbench, circuit: Circuit, report: Report) {
  if (!isClock(circuit)) return null;
  const running = m.play.last !== null;
  const invalid = !running && m.notice === invalidClockTime;
  const { displays, face } = clockFace(m.bench, report);
  const note = (message: string) => h.p.class("wiring-note").children(message);
  let snapshot;
  try { snapshot = advanceClock(circuit, 0); }
  catch (error) { return note(error instanceof Error ? error.message : "Check the clock wiring."); }
  const change = h.button.class("primary").on("click", Act.Control({ request: running ? "pause" : "run" }));
  const step = h.button.on("click", Act.ClockStep());
  return h.section.class("timepiece").attr("aria-label", "24-hour clock").children(
    h.div.class("clock-face").children(
      h.div.class("row").children(h.strong.children("24-hour clock"), h.span.children(running ? "Running" : "Paused")),
      displays.length ? h.div.class("clock-digits").attrs({ role: "img", "aria-label": "Displays " + face }).children(
        ...displays.map(display => h.svg.attrs({ viewBox: "-32 -48 64 96", "aria-hidden": "true" })
          .children(sevenSegment(h, display.lit))),
      ) : null,
      h.div.class("row").children(h.span.children("1 Hz"), h.span.children("Counters " + snapshot.time)),
    ),
    ...snapshot.warnings.map(note),
    face !== snapshot.time ? note("The displays differ from the count. Check their order, decoders and segment wiring.") : null,
    h.div.class("clock-buttons").children(
      (m.saved || running ? change : change.attr("disabled", "")).children(running ? "Pause" : "Run"),
      (running ? step.attr("disabled", "") : step).children("+1 s"),
      h.select.attr("aria-label", "Clock speed").value(String(m.play.rate)).on("input", ({ value }) =>
        Act.Control({ request: value === "3600" ? 3600 : value === "60" ? 60 : 1 })).children(
          ...[1, 60, 3600].map(n => h.option.attr("value", String(n)).children(n + "×"))),
    ),
    running ? h.p.children("Pause to set the time. Opening the analyzer or editing a wire pauses the clock.") :
      h.form.on("submit", ({ fields }) => Act.ClockSet({ value: String(fields.time ?? "").trim() })).children(
        h.input.attrs({ name: "time", "aria-label": "24-hour time", placeholder: "HH:MM:SS", autocomplete: "off", required: "",
          ...(invalid ? { "aria-invalid": "true", "aria-describedby": "clock-time-error" } : {}) }),
        h.button.attr("type", "submit").children("Set time"),
      ),
    invalid ? h.p.class("wiring-note").attrs({ id: "clock-time-error", role: "alert" }).children(invalidClockTime) : null,
    h.details.children(h.summary.children("Trace a missed carry"),
      h.p.children("In the 24-hour clock example, pause and set 12:34:59. Find SecondCarry in Inspect item and delete it. Step one second. Which pair failed to advance?"),
      h.p.children("Undo the step and the deletion. Step again. Follow pin 4 on Seconds to pin 1 on Minutes.")),
  );
}
