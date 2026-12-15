import { Effect, Schema } from "effect";
import { Command } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Bench, checkBench } from "./bench.js";
import { workSurface } from "./bench-canvas.js";
import { benchHint, benchPanel } from "./bench-panel.js";
import { fromBoard } from "./convert.js";
import { paperSize } from "./editor.js";
import { browserStorage, keys } from "./storage.js";
import { paletteIcon } from "./symbols.js";
import { Act, type Tool, Workbench, initialBench, updateBench } from "./workbench.js";

const copyUrl = "?editor=schematic&copy=board";

export const restoreBench = Effect.try(() => {
  const text = browserStorage.getItem(keys.board);
  return { ...initialBench(text ? checkBench(JSON.parse(text)) : undefined), hasCopy: browserStorage.getItem(keys.copy) !== null };
}).pipe(Effect.orElseSucceed(() => ({
  ...initialBench(), saved: false, notice: "Could not load your board. Editing will replace the local draft.",
})));

const Save = Command.make("SaveBench", { args: Bench }, bench =>
  Effect.try(() => browserStorage.setItem(keys.board, JSON.stringify(bench))).pipe(Effect.match({
    onSuccess: () => Act.Saved({ success: true }),
    onFailure: () => Act.Saved({ success: false }),
  })),
);

const Measure = Command.make("MeasureBench", { args: { delta: Schema.Finite } }, ({ delta }) =>
  Effect.sync(() => Act.Resize({ delta, size: paperSize() })),
);

const Generate = Command.make("GenerateSchematic", {
  args: { bench: Bench, replace: Schema.Boolean },
}, ({ bench, replace }) =>
  Effect.try(() => {
    if (!replace && browserStorage.getItem(keys.copy) !== null) return Act.Replace();
    const drawing = fromBoard(bench);
    browserStorage.setItem(keys.copy, JSON.stringify(drawing));
    location.assign(copyUrl);
    return Act.Copied();
  }).pipe(Effect.orElseSucceed(() => Act.CopyError())),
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
  ["resistor", "Resistor"], ["led", "LED"], ["jumper", "Jumper"],
];

function toolbar(h: H, m: Workbench) {
  const icon = (d: string) => h.svg.attrs({
    width: "32", height: "24", viewBox: "0 0 32 24", "aria-hidden": "true",
  }).children(h.path.attrs({ d, fill: "none", stroke: "currentColor", "stroke-width": "2" }));
  return h.div.class("toolstrip").attr("aria-label", "Breadboard tools").children(
    h.button.on("click", Act.AddBoard()).children(icon("M3 4H21V20H3ZM6 8H18M6 12H18M6 16H18M22 12H32M27 7V17"), "Board"),
    ...tools.map(([tool, label]) => {
      const btn = h.button.attr("aria-pressed", m.tool === tool ? "true" : "false").on("click", Act.Tool({ tool }));
      return (m.bench.boards.length ? btn : btn.attr("disabled", "")).children(
        tool === "jumper" ? icon("M6 18V7Q6 5 8 5H24Q26 5 26 7V18M3 19H9M23 19H29") : paletteIcon(h, tool),
        label,
      );
    }),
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
  subscriptions: $ => $.model.replacing ? [] : [HtmlSubscription.onDocument("keydown", key, { preventDefault: true })],
  update: ($, act) => {
    if (act._tag === "View") return $.run(Measure.make({ delta: act.delta }));
    if (act._tag === "Generate") {
      if (!$.model.saved || !$.model.bench.parts.length) return $.model;
      return $.run(Generate.make({ bench: $.model.bench, replace: $.model.replacing }));
    }
    const next = updateBench($.model, act);
    if (next.bench === $.model.bench) return next;
    const save = $.set(next).run(Save.make(next.bench));
    return act._tag === "AddBoard" || $.model.bench.boards.length !== next.bench.boards.length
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
          historyButton(h, "Undo", Act.Undo(), !!m.past.length || !!m.first),
          historyButton(h, "Redo", Act.Redo(), !!m.future.length),
          historyButton(h, "Clear", Act.Clear(), !empty),
          !m.bench.parts.length && m.hasCopy ? h.a.class("lesson-link").attr("href", copyUrl).children("Open copy")
            : historyButton(h, "Schematic copy", Act.Generate(), !!m.bench.parts.length && m.saved),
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
            m.hover ? h.strong.children(m.hover + " · ") : null, hint,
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
      h.dialog.modal(m.replacing).attr("aria-label", "Schematic copy").on("cancel", Act.Cancel()).children(
        h.h2.children("A board copy already exists"),
        h.p.children("Open the existing schematic or replace it with a fresh copy of this board. Replacing it discards edits to that copy. Your hand-drawn schematic is separate."),
        h.div.class("row").children(
          h.button.on("click", Act.Cancel()).children("Cancel"),
          h.a.class("lesson-link").attr("href", copyUrl).children("Open copy"),
          h.button.class("primary").on("click", Act.Generate()).children("Replace copy"),
        ),
      ),
    );
  },
});
