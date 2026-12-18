import { Effect, Layer, Schema } from "effect";
import { Command, Component } from "effect/ui";
import { BrowserHost, Html, HtmlCommand, HtmlFiles } from "effect/ui/html";
import { defaults, evaluate, parseProject, Project, restoreLesson, type Experiment } from "./lesson.js";
import { Message } from "./messages.js";
import { Action, Practice, practiceReading, startPractice, updatePractice } from "./practice.js";
import { breadboard, schematic } from "./diagrams.js";
import { holeNets, probe } from "./first-light.js";
import { Editor, restoreSketch } from "./editor.js";
import { BenchEditor, restoreBench } from "./bench-editor.js";
import { Offline } from "./files.js";
import { browserStorage, keys, writeDraft } from "./storage.js";

const Initial = Schema.Struct({ project: Schema.NullOr(Project), stored: Schema.NullOr(Schema.String) });
const Model = Schema.Struct({
  practice: Schema.NullOr(Practice),
  project: Project, guide: Schema.Boolean, saved: Schema.Boolean,
  stored: Schema.NullOr(Schema.String), blocked: Schema.Boolean,
  importing: Schema.Boolean, draft: Schema.String, invalid: Schema.Boolean,
  exporting: Schema.Boolean, copyStatus: Schema.String,
  probing: Schema.Boolean, hole: Schema.String,
});

const Download = Command.make("Download", { args: Project }, project =>
  HtmlFiles.download(new File([JSON.stringify(project, null, 2)], "first-light.breaded.json", {
    type: "application/json",
  })).pipe(Effect.as(Component.noop)),
);

const Copy = Command.make("Copy", { args: Project }, project =>
  Effect.tryPromise(() => navigator.clipboard.writeText(JSON.stringify(project, null, 2))).pipe(
    Effect.match({
      onSuccess: () => Message.ClipboardResult({ copied: true }),
      onFailure: () => Message.ClipboardResult({ copied: false }),
    }),
  ),
);

const ReadProject = Command.make("ReadProject", {
  args: { file: Schema.instanceOf(File) }, mode: "switch",
}, ({ file }) => HtmlFiles.readAsText(file).pipe(
  Effect.match({
    onSuccess: text => Message.EditImport({ text }),
    onFailure: () => Message.FileFailed(),
  }),
));

const Save = Command.make("SaveProject", {
  args: { project: Project, stored: Schema.NullOr(Schema.String), importing: Schema.Boolean },
}, ({ project, stored, importing }) => {
  const text = JSON.stringify(project);
  return writeDraft(keys.lesson, text, stored).pipe(Effect.map(result => {
    if (importing) return result === "saved" ? Message.Imported({ project, stored: text }) : Message.ImportBlocked();
    return Message.SaveResult({ saved: result === "saved", stored: result === "saved" ? text : stored });
  }));
});

type H = Html.H<Message>;
const icons = {
  board: "M2 4h20v16H2zM6 8h1m4 0h1m4 0h1M6 16h1m4 0h1m4 0h1M6 12h12",
  schema: "M2 12h4l2-5 4 10 4-10 2 5h4",
  reset: "M3 11a9 9 0 1 1 2 7M3 4v7h7",
  save: "M5 12l4 4L19 6",
  open: "M2 19V5h7l3 3h9v3M2 19l4-8h16l-4 8z",
  export: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
  hint: "M9 18h6m-5 4h4M9 15C9 13 5 12 5 8a7 7 0 1 1 14 0c0 4-4 5-4 7",
  flip: "M2 8h19l-4-4M22 16H3l4 4",
  pulse: "M1 12h6l3-9 4 18 3-9h6",
  sliders: "M4 7h4m4 0h8M4 17h8m4 0h4M8 4h4v6H8zM12 14h4v6h-4z",
  warn: "M2 21 12 3l10 18zM12 10v4m0 3v.1",
};
function icon(h: H, name: keyof typeof icons) {
  return h.svg.attrs({
    viewBox: "0 0 24 24", fill: "none", "stroke-width": "1.8", stroke: "currentColor",
    "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true",
  }).class("icon").children(h.path.attr("d", icons[name]));
}

function header(h: H, project: Project, saved: boolean, practice = false) {
  const view = (name: Project["view"], title: string) => h.button
    .attr("aria-pressed", project.view === name ? "true" : "false")
    .on("click", Message.ChangeView({ view: name }))
    .children(icon(h, name === "breadboard" ? "board" : "schema"), title);
  return h.header.children(
    h.div.class("brand").children(h.img.attrs({ src: "/toast.svg", alt: "" }), "Breaded",
      h.span.class("lesson").children(practice ? "Practice" : "First light"),
      practice ? null : h.a.class("editor-link").attr("href", "?editor=schematic").children("Draw circuit"),
      practice ? null : h.a.class("editor-link").attr("href", "?editor=board").children("Wire board")),
    h.nav.attr("aria-label", "Circuit view").children(view("breadboard", "Breadboard"), view("schematic", "Schematic")),
    practice ? h.div.class("files").children(
      h.button.class("editor-link").on("click", Message.Practice({ action: Action.Exit() })).children("Exit practice"),
    ) : h.div.class("files").children(
      Offline(h, {}),
      h.span.class(saved ? "saved" : "unsaved").children(saved ? icon(h, "save") : icon(h, "warn"), saved ? "Saved locally" : "Unsaved"),
      h.button.attrs({ title: "Load project JSON", "aria-label": "Load project JSON" })
        .on("click", Message.ShowImport()).children(icon(h, "open")),
      h.button.class("export").on("click", Message.ShowExport()).children(icon(h, "export"), "Export"),
    ),
  );
}

function explain(h: H, reading: Experiment) {
  const { project: p, lit, warnings } = reading;
  const overload = lit && warnings.length > 0;
  let title = "Why does the LED light up?";
  let message = "The switch closes the loop. This LED model uses 2 V when conducting, leaving " +
    (p.volts - 2).toFixed(1) + " V across the resistor. Increase resistance to reduce the current.";
  if (!p.closed) {
    title = "The switch breaks the loop";
    message = "Current needs a complete path back to the supply. With the switch open, no current flows. The LED’s unconnected side has no defined voltage in this model.";
  } else if (p.reversed) {
    title = "The LED is backwards";
    message = "This model lets current pass in only one direction. Choose Reversed under Circuit controls to turn the LED around. Reverse breakdown is outside this model.";
  } else if (!lit) {
    title = "The supply is too low";
    message = "This simplified LED needs more than 2 V across the series circuit to pass current. Try increasing the supply voltage.";
  } else if (overload) {
    const min = Math.ceil((p.volts - 2) / 0.02 / 10) * 10;
    title = "Too much current for D1";
    message = "The current exceeds this example LED’s 20 mA rating. Increase the resistance to at least " + min + " Ω at this voltage. Damage is not simulated.";
  }
  return h.section.class(overload ? "hint danger" : "hint").attr("aria-live", "polite").children(
    icon(h, overload ? "warn" : "hint"), h.div.children(h.h2.children(title), h.p.children(message)),
  );
}

const holeOptions = Object.keys(holeNets(false)).sort((a, b) =>
  a.localeCompare(b, "en", { numeric: true }));

function probePanel(h: H, reading: Experiment, hole: string) {
  const { volts, pins, contacts } = probe(reading, hole);
  const value = volts === null ? "Floating" : volts.toFixed(2) + " V";
  return h.section.class("probe").attr("aria-label", "Voltage probe").children(
    h.label.children("Hole ", h.select.attr("aria-label", "Probe hole").value(hole)
      .on("input", ({ value }) => Message.Probe({ hole: value }))
      .children(...holeOptions.map(id => h.option.attr("value", id).children(id.slice(3))))),
    h.div.attr("aria-live", "polite").children(
      h.strong.children(value), " relative to V1 −",
      h.div.children(contacts.length + " linked holes · " + (pins.join(" ↔ ") || "No component pins")),
    ),
  );
}

function meter(h: H, reading: Experiment) {
  const { volts, amps, lit, project: p } = reading;
  const drop = volts.a;
  const current = (amps.D1! * 1000).toFixed(2);
  const led = drop === undefined ? "Floating" : ((p.reversed ? -1 : 1) * drop).toFixed(2) + " V";
  return h.section.class("meter").attr("aria-label", "Live measurements").children(
    h.div.class("row").children(h.span.children("Loop current"), icon(h, "pulse")),
    h.output.children(current, h.small.children(" mA")),
    h.div.class("row").children("Across R1", h.strong.children((lit ? amps.R1! * p.ohms : 0).toFixed(2) + " V")),
    h.div.class("row").children("Across D1", h.strong.children(led)),
    h.div.class("formula").children(lit ? (p.volts - drop!).toFixed(1) + " V ÷ " + p.ohms + " Ω ≈ " + current + " mA" : "No current through D1"),
  );
}

function controls(h: H, r: Experiment) {
  const p = r.project;
  const name = (id: string, text: string) => h.span.class("name").children(h.code.children(id), text);
  const slider = (voltage: boolean) => {
    const value = voltage ? p.volts : p.ohms;
    const id = voltage ? "V1" : "R1";
    const unit = voltage ? " V" : " Ω";
    const [min, max, step] = voltage ? [0, 12, 0.5] as const : [10, 1000, 10] as const;
    return h.div.class("field").children(
      h.div.class("row").children(h.label.attr("for", id).children(name(id, voltage ? "DC supply" : "Resistance")),
        h.b.children((voltage ? value.toFixed(1) : value) + unit)),
      h.input.attrs({ id, type: "range", min: String(min), max: String(max), step: String(step), "aria-valuetext": value + unit })
        .value(String(value)).on("input", ({ value }) => voltage
          ? Message.SetVoltage({ value: Number(value) }) : Message.SetResistance({ value: Number(value) })),
      h.div.class("row extent").children(h.span.children(min + unit), h.span.children(max + unit)),
    );
  };
  return h.aside.children(
    h.div.class("row heading").children(h.h1.children(icon(h, "sliders"), "Circuit controls"),
      h.button.on("click", Message.Reset()).children(icon(h, "reset"), "Reset")),
    slider(true), slider(false),
    h.div.class("row control").children(name("S1", "Switch"),
      h.button.class("toggle").attrs({ role: "switch", "aria-checked": p.closed ? "true" : "false", "aria-label": "Switch S1" })
        .on("click", Message.ToggleSwitch()).children(p.closed ? "Closed" : "Open", h.span)),
    h.div.class("row control").children(name("D1", "Red LED"),
      h.button.class("flip").attr("aria-pressed", p.reversed ? "true" : "false")
        .on("click", Message.FlipLED()).children(icon(h, "flip"), p.reversed ? "Reversed" : "Flip LED")),
    meter(h, r),
  );
}

const startButton = Html.ref("PracticeStart", "button");
const promptHeading = Html.ref("PracticeHeading", "h1");
const focusPrompt = () => HtmlCommand.focus(promptHeading, () => Component.noop);

function practicePanel(h: H, state: Practice) {
  const { title, question, options, reading, correct, outcome, explanation } = practiceReading(state);
  const board = state.view === "breadboard";
  const button = (text: string, action: typeof Action.Type, style = "") =>
    h.button.class(style).on("click", Message.Practice({ action })).children(text);
  const before = state.answer === null;
  return h.div.class("shell practice").children(
    header(h, reading.project, false, true),
    h.main.children(
      h.div.class("canvas").children(
        h.div.class("row tools").children(
          h.span.class("status").children(h.i, before ? "Starting circuit" : "After the change"),
          h.button.class("guide").attr("aria-pressed", state.guide ? "true" : "false")
            .on("click", Message.ToggleGuide()).children(h.span, board ? "Show connections" : "Show current"),
        ),
        h.div.class("drawing").children(board ? breadboard(h, reading, state.guide, null, false)
          : schematic(h, reading, state.guide, false)),
        h.section.class("hint").children(icon(h, "hint"), h.div.children(
          h.h2.children(before ? "Make a prediction" : "What changed?"),
          h.p.id("practice-hint").children(explanation ?? "Choose an answer to change the circuit and check the meter. Your own circuit stays as you left it."),
        )),
      ),
      h.aside.attr("aria-label", "Practice").children(
        h.div.class("practice-step").children("First light · " + (state.step + 1) + " of 3"),
        h.div.children(
          h.h1.ref(promptHeading).attrs({ tabindex: "-1", "aria-describedby":
            before ? "practice-question" : "practice-result practice-hint" }).children(title),
          h.p.id("practice-question").class("question").children(question),
          state.answer === null ? null : h.div.id("practice-result").class("result").children(
            h.strong.children(correct ? "Correct · " + outcome : "Measured · " + outcome),
            correct ? null : h.p.children("You predicted “" + options[state.answer] + "”."),
          ),
        ),
        before ? h.div.class("choices").children(...([0, 1, 2] as const).map(index =>
          button(options[index], Action.Choose({ index })))) :
          h.div.class("row trial-actions").children(
            button("Try again", Action.Retry()),
            button(state.step === 2 ? "Finish" : "Next question", Action.Next(), "primary"),
          ),
        meter(h, reading),
      ),
    ),
  );
}

const App = Html.component({ name: "FirstLight", props: Initial, model: Model, message: Message }).make({
  init: ($) => {
    const { project, stored } = $.props;
    const initial = $.set({
      project: project ?? defaults, practice: null, stored, blocked: false, guide: false, saved: false, draft: "", importing: false,
      invalid: false, exporting: false, copyStatus: "", probing: false, hole: "B1.c17",
    });
    return project ? initial.run(Save.make({ project, stored, importing: false })) : initial;
  },
  update: ($, msg) => {
    const p = $.model.project;
    const trial = $.model.practice;
    if (trial) {
      const action = msg._tag === "ChangeView" ? Action.View({ view: msg.view })
        : msg._tag === "ToggleGuide" ? Action.Guide()
        : msg._tag === "Practice" ? msg.action : null;
      if (action) {
        const practice = updatePractice(trial, action);
        const change = $.evolve({ practice });
        if (action._tag === "View" || action._tag === "Guide") return change;
        return change.run(practice ? focusPrompt() : HtmlCommand.focus(startButton, () => Component.noop));
      }
      // Pending storage acknowledgements still belong to the user's project.
      if (msg._tag !== "SaveResult" && msg._tag !== "Imported" && msg._tag !== "ImportBlocked") return $.model;
    }
    const apply = (project: Project) => $.evolve({ project, importing: false, draft: "", invalid: false })
      .run(Save.make({ project, stored: $.model.stored, importing: false }));
    switch (msg._tag) {
      case "StartPractice": return $.evolve({ practice: startPractice(p.view) }).run(focusPrompt());
      case "Practice": return $.model;
      case "ChangeView": return apply({ ...p, view: msg.view });
      case "ToggleSwitch": return apply({ ...p, closed: !p.closed });
      case "FlipLED": return apply({ ...p, reversed: !p.reversed });
      case "SetVoltage": return apply({ ...p, volts: msg.value });
      case "SetResistance": return apply({ ...p, ohms: msg.value });
      case "ToggleGuide": return $.evolve({ guide: !$.model.guide });
      case "ToggleProbe": return $.evolve({ probing: !$.model.probing });
      case "Probe": return Object.hasOwn(holeNets(p.reversed), msg.hole) ? $.evolve({ hole: msg.hole }) : $.model;
      case "Reset": return apply({ ...defaults, view: p.view });
      case "SaveResult": return $.evolve({ saved: msg.saved, stored: msg.stored });
      case "ShowImport": return $.evolve({ importing: true, blocked: false });
      case "Imported": return $.evolve({ project: msg.project, stored: msg.stored, importing: false, draft: "",
        saved: true, blocked: false, invalid: false });
      case "ImportBlocked": return $.evolve({ blocked: true, invalid: false });
      case "ShowExport": return $.evolve({ exporting: true, copyStatus: "" });
      case "Download": return $.run(Download.make(p));
      case "Copy": return $.run(Copy.make(p));
      case "ClipboardResult": return $.evolve({ copyStatus: msg.copied ? "Copied" : "Select and copy the JSON above." });
      case "ChoseFile": return msg.file.size <= 16384
        ? $.evolve({ draft: "", invalid: false }).run(ReadProject.make({ file: msg.file }))
        : $.evolve({ draft: "", invalid: true }).run(Command.interrupt(ReadProject));
      case "FileFailed": return $.evolve({ invalid: true });
      case "EditImport": return $.evolve({ draft: msg.text, invalid: false, blocked: false });
      case "Cancel": return $.evolve({ exporting: false, importing: false, invalid: false, draft: "" }).run(Command.interrupt(ReadProject));
      case "Load": {
        try { return $.run(Save.make({ project: parseProject($.model.draft), stored: $.model.stored, importing: true })); }
        catch { return $.evolve({ invalid: true }); }
      }
    }
  },
  view: (h, model) => {
    if (model.practice) return practicePanel(h, model.practice);
    const { project, guide } = model;
    const r = evaluate(project);
    const board = project.view === "breadboard";
    return h.div.class("shell").children(
      header(h, project, model.saved),
      h.main.children(
        h.div.class("canvas").children(
          h.div.class("row tools").children(
            h.span.class("status").children(h.i, "Live DC"),
            h.div.class("actions").children(
              h.button.ref(startButton).class("practice-start").on("click", Message.StartPractice()).children(icon(h, "hint"), "Practice"),
              board ? h.button.class("guide").attr("aria-pressed", model.probing ? "true" : "false")
                .on("click", Message.ToggleProbe()).children(h.span, "Probe voltage") : null,
              h.button.class("guide").attr("aria-pressed", guide ? "true" : "false")
                .on("click", Message.ToggleGuide()).children(h.span, board ? "Show connections" : "Show current"),
            ),
          ),
          board && model.probing ? probePanel(h, r, model.hole) : null,
          h.div.class("drawing").children(board ? breadboard(h, r, guide, model.probing ? model.hole : null) : schematic(h, r, guide)),
          explain(h, r),
        ),
        controls(h, r),
      ),
      h.dialog.modal(model.exporting).attr("aria-label", "Export project").on("cancel", Message.Cancel()).children(
        h.h2.children("Export First light"),
        h.textarea.attrs({ "aria-label": "Exported JSON", readonly: "" }).value(JSON.stringify(project, null, 2)),
        h.div.class("row").children(
          h.button.on("click", Message.Cancel()).children("Close"),
          h.button.on("click", Message.Copy()).children("Copy JSON"),
          h.button.class("primary").on("click", Message.Download()).children("Download"),
        ),
        model.copyStatus ? h.p.attr("role", "status").children(model.copyStatus) : null,
      ),
      h.dialog.modal(model.importing).attr("aria-label", "Load project").on("cancel", Message.Cancel()).children(
        h.h2.children("Load a First light project"),
        h.p.children("Choose an exported file or paste its JSON. Loading replaces your current circuit."),
        model.importing ? h.input.attrs({ type: "file", accept: ".json", "aria-label": "Choose project file" })
          .on("input", ({ files }) => files[0] ? Message.ChoseFile({ file: files[0] }) : undefined) : null,
        h.textarea.attr("aria-label", "Project JSON").value(model.draft).on("input", ({ value }) => Message.EditImport({ text: value })),
        model.invalid ? h.p.attr("role", "alert").children("Use a valid version 1 First light project up to 16 KB.") : null,
        model.blocked ? h.p.attr("role", "alert").children("Import failed. Check browser storage or reload the newer draft. Your current experiment is unchanged.") : null,
        h.div.class("row").children(h.button.on("click", Message.Cancel()).children("Cancel"),
          h.button.class("primary").on("click", Message.Load()).children("Load project")),
      ),
    );
  },
});

const container = document.getElementById("app")!;
const editor = new URLSearchParams(location.search).get("editor");
if (editor === "board") {
  document.title = "My breadboard · Breaded";
  Effect.runFork(Effect.flatMap(restoreBench, initial => Layer.launch(BrowserHost.mount(BenchEditor, initial, container))));
} else if (editor === "schematic") {
  const copy = new URLSearchParams(location.search).get("copy") === "board";
  document.title = copy ? "Board copy · Breaded" : "My schematic · Breaded";
  Effect.runFork(Effect.flatMap(restoreSketch(copy), initial => Layer.launch(BrowserHost.mount(Editor, initial, container))));
} else {
  Effect.runFork(Effect.flatMap(restoreLesson(browserStorage), initial => Layer.launch(BrowserHost.mount(App, initial, container))));
}
