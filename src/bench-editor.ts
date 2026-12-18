import { Effect, Schema, Stream } from "effect";
import { Command, Subscription } from "effect/ui";
import { Transport } from "./timepiece.js";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Bench } from "./bench.js";
import { Files, Offline } from "./files.js";
import { boardFile, draftText, drawingFile, readBoard, tooLarge, verifyDependencies } from "./portable.js";
import { workSurface } from "./bench-canvas.js";
import { benchHint, benchPanel } from "./bench-panel.js";
import { generateDrawing } from "./generate-drawing.js";
import { paperSize } from "./editor.js";
import { browserStorage, keys, writeDraft } from "./storage.js";
import { paletteIcon } from "./symbols.js";
import { chipTools } from "./chip-tools.js";
import { Act, type Tool, Workbench, initialBench, updateBench } from "./workbench.js";

const copyUrl = "?editor=schematic&copy=board";

const now = Effect.sync(() => Math.floor(performance.now()));
const Stamp = Command.make("TimeClockControl", { args: { request: Transport } }, ({ request }) =>
  now.pipe(Effect.map(now => Act.ClockAt({ request, now }))));
const refresh = Subscription.make("ClockRefresh", Stream.tick("250 millis").pipe(
  Stream.mapEffect(() => now), Stream.map(now => Act.ClockAt({ request: "tick", now })),
));

export const restoreBench = Effect.try(() => {
  const text = browserStorage.getItem(keys.board);
  try {
    const file = text === null ? undefined : readBoard(JSON.parse(text));
    verifyDependencies(file?.requires ?? []);
    return { ...initialBench(file?.data), hasCopy: browserStorage.getItem(keys.copy) !== null,
      stored: text, requires: file?.requires ?? [] };
  } catch (error) {
    return { ...initialBench(), saved: false, recovery: true, stored: text,
      notice: "Restore a backup or missing library in Files. " + String(error).slice(0, 120) };
  }
}).pipe(Effect.orElseSucceed(() => ({
  ...initialBench(), saved: false, notice: "Could not load your board. Check browser storage.",
})));

const Save = Command.make("SaveBench", { args: { text: Schema.String, stored: Schema.NullOr(Schema.String) } }, ({ text, stored }) =>
  writeDraft(keys.board, text, stored).pipe(Effect.map(result => Act.Saved({ result, text }))),
);

const Measure = Command.make("MeasureBench", { args: { delta: Schema.Finite } }, ({ delta }) =>
  Effect.sync(() => Act.Resize({ delta, ...paperSize() })),
);

const Generate = Command.make("GenerateSchematic", {
  args: { bench: Bench, expectedCopy: Schema.NullOr(Schema.String), requires: Schema.Array(Schema.String), stored: Schema.NullOr(Schema.String) },
  mode: "switch",
}, ({ bench, expectedCopy, requires, stored }) =>
  Effect.gen(function* () {
    const current = Effect.try(() => {
      if (browserStorage.getItem(keys.board) !== stored) return false;
      verifyDependencies(requires);
      return true;
    });
    const boardChanged = Act.Saved({ result: "conflict", text: "" });
    const copyChanged = Act.CopyError({ notice: "The schematic copy changed in another tab. Choose Schematic copy again to review it." });
    if (!(yield* current)) return boardChanged;
    const copy = yield* Effect.try(() => browserStorage.getItem(keys.copy));
    if (copy !== expectedCopy) return copy !== null && expectedCopy === null ? Act.Replace({ expected: copy }) : copyChanged;

    const drawing = yield* generateDrawing(bench);
    const text = yield* Effect.try(() => draftText(drawingFile(drawing, requires)));
    if (!text) return Act.CopyTooLarge();
    // A second tab can change either draft or the library while layout runs.
    if (!(yield* current)) return boardChanged;
    const result = yield* writeDraft(keys.copy, text, expectedCopy);
    if (result === "conflict") return copyChanged;
    if (result === "blocked") return Act.CopyError({});
    yield* Effect.try(() => location.assign(copyUrl));
    return Act.Copied();
  }).pipe(Effect.orElseSucceed(() => Act.CopyError({ notice: "Could not create a schematic copy. Check browser storage and required chips, then try again." }))),
);

function key(e: Html.KeyPayload) {
  if (e.editable || e.alt || e.composing) return;
  const k = e.key.toLowerCase();
  if (e.ctrl || e.meta) {
    if (k === "z") return e.shift ? Act.Redo() : Act.Undo();
    if (k === "y") return Act.Redo();
    return;
  }
  if (k === "escape") return Act.Cancel();
  if (k === "delete" || k === "backspace") return Act.Delete();
  if (k === "r") return Act.Rotate();
}

type H = Html.H<Act>;
const tools: readonly [Exclude<Tool, "move" | "from" | "to">, string][] = [
  ["select", "Select"], ["pan", "Pan"], ["source", "Supply"], ["switch", "Switch"],
  ["resistor", "Resistor"], ["capacitor", "Capacitor"], ["inductor", "Inductor"], ["led", "LED"], ["diode", "Diode"], ["npn", "NPN"],
  ["ic", "74LS00"], ["ic", "NE555"], ["jumper", "Jumper"],
];

function toolbar(h: H, m: Workbench) {
  const icon = (d: string) => h.svg.attrs({
    width: "32", height: "24", viewBox: "0 0 32 24", "aria-hidden": "true",
  }).children(h.path.attrs({ d, fill: "none", stroke: "currentColor", "stroke-width": "2" }));
  return h.div.class("toolstrip").attr("aria-label", "Breadboard tools").children(
    h.button.on("click", Act.AddBoard()).children(icon("M3 4H21V20H3ZM6 8H18M6 12H18M6 16H18M22 12H32M27 7V17"), "Board"),
    ...tools.map(([tool, label]) => {
      const active = m.tool === tool && (tool !== "ic" || (m.custom ?? "74LS00") === label);
      const btn = h.button.attr("aria-pressed", active ? "true" : "false")
        .on("click", label === "NE555" ? Act.PlaceChip({ chip: label }) : Act.Tool({ tool }));
      return (m.bench.boards.length ? btn : btn.attr("disabled", "")).children(
        tool === "jumper" ? icon("M6 18V7Q6 5 8 5H24Q26 5 26 7V18M3 19H9M23 19H29") : paletteIcon(h, tool),
        label,
      );
    }),
    chipTools(h, m.tool === "ic" ? m.custom : null, chip => Act.PlaceChip({ chip }), m.bench.boards.length > 0),
  );
}

function historyButton(h: H, label: string, act: Act, enabled: boolean) {
  const button = h.button.on("click", act);
  return (enabled ? button : button.attr("disabled", "")).children(label);
}

export const BenchEditor = Html.component({
  name: "Breadboard", props: Workbench, model: Workbench, message: Act,
}).make({
  init: $ => $.set($.props).run(Measure.make({ delta: 0 })),
  subscriptions: $ => $.model.generating || $.model.replacing || $.model.filing ? [] : [
    HtmlSubscription.onDocument("keydown", key, { preventDefault: true }),
    $.model.play.last !== null && refresh,
  ],
  update: ($, act) => {
    const next = updateBench($.model, act);
    if (next.generating && !$.model.generating) {
      const { bench, expectedCopy, requires, stored } = next;
      return $.set(next).run(Generate.make({ bench, expectedCopy, requires, stored }));
    }
    if ($.model.generating && (act._tag === "Cancel" || act._tag === "Saved")) {
      return $.set(next).run(Command.interrupt(Generate));
    }
    if ($.model.generating || $.model.replacing) return next;
    if (act._tag === "Control") return $.run(Stamp.make({ request: act.request }));
    if (act._tag === "View") return $.run(Measure.make({ delta: act.delta }));
    if (act._tag === "Imported" || act._tag === "Locate") return $.set(next).run(Measure.make({ delta: 0 }));
    if (next.bench === $.model.bench || next.recovery) return next;
    const text = draftText(boardFile(next.bench, next.requires));
    if (!text) return { ...$.model, play: { ...$.model.play, last: null }, drag: null, notice: tooLarge };
    const save = $.set(next).run(Save.make({ text, stored: next.stored }));
    return act._tag === "AddBoard" || act._tag === "Load" || $.model.bench.boards.length !== next.bench.boards.length
      ? save.run(Measure.make({ delta: 0 })) : save;
  },
  view: (h, m) => {
    const { canvas, analysis, probing } = workSurface(h, m);
    const empty = !m.bench.boards.length;
    const hint = benchHint(m);
    return h.div.class("editor bench").children(
      canvas,
      h.header.children(
        h.a.class("brand").attr("href", "./").children(h.img.attrs({ src: "/toast.svg", alt: "" }), "Breaded"),
        h.div.class("editor-name").children("My breadboard", h.small.children(m.saved ? "Local draft" : "Unsaved")),
        h.div.class("edit-actions").children(
          Offline(h, {}),
          Files(h, {
            props: { project: boardFile(m.bench, m.requires), copy: false, stored: m.stored },
            onEmit: event => event._tag === "Visible" ? Act.Files({ open: event.open })
              : event._tag === "Place" ? Act.PlaceChip({ chip: event.chip })
              : event.file.kind === "board" ? Act.Imported({
                bench: event.file.data, requires: event.file.requires, stored: event.stored,
              }) : undefined,
          }),
          historyButton(h, "Undo", Act.Undo(), !!m.past.length || !!m.first),
          historyButton(h, "Redo", Act.Redo(), !!m.future.length),
          historyButton(h, "Clear", Act.Clear(), !empty),
          !m.bench.parts.length && m.hasCopy ? h.a.class("lesson-link").attr("href", copyUrl).children("Open copy")
            : historyButton(h, "Schematic copy", Act.Generate(), !!m.bench.parts.length && m.saved && !m.generating && !m.replacing),
          h.a.class("lesson-link").attr("href", "./").children("First light"),
        ),
      ),
      h.div.class("overlays").children(
        toolbar(h, m),
        empty ? h.div.class("blank-paper").children(
          h.h2.children("Wire your first board"),
          h.p.children("Start with 400 holes, four power rails and an empty workbench."),
          h.button.class("primary").on("click", Act.AddBoard()).children("Add breadboard"),
        ) : null,
        h.div.class("paper-footer").children(
          h.span.class("paper-help").attr("role", "status").children(
            m.hover ? h.strong.children(m.hover + " · ") : null, m.notice || hint,
          ),
          h.div.class("zoom").children(
            h.button.attr("aria-label", "Zoom out").on("click", Act.View({ delta: -0.2 })).children("−"),
            h.span.children(Math.round(m.zoom * 100) + "%"),
            h.button.attr("aria-label", "Zoom in").on("click", Act.View({ delta: 0.2 })).children("+"),
            h.button.on("click", Act.View({ delta: 0 })).children("Fit"),
          ),
        ),
      ),
      benchPanel(h, m, analysis, probing),
      h.dialog.modal(m.generating || m.replacing).attr("aria-label", "Schematic copy").on("cancel", Act.Cancel()).children(
        h.h2.children(m.generating ? "Creating schematic copy…" : "A board copy already exists"),
        m.generating ? h.p.attr("role", "status").children("Placing components and routing wires.")
          : h.p.children("Open the existing schematic or replace it with a fresh copy of this board. Replacing it discards edits to that copy. Your hand-drawn schematic is separate."),
        h.div.class("row").children(
          h.button.on("click", Act.Cancel()).children("Cancel"),
          m.generating ? h.progress.attr("aria-label", "Schematic layout")
            : h.a.class("lesson-link").attr("href", copyUrl).children("Open copy"),
          m.generating ? null : h.button.class("primary").on("click", Act.ConfirmReplace()).children("Replace copy"),
        ),
      ),
    );
  },
});
