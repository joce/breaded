import { Effect, Schema } from "effect";
import { Command } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { Files, Offline } from "./files.js";
import { draftText, drawingFile, readDrawing, tooLarge, verifyDependencies } from "./portable.js";
import { browserStorage, keys, writeDraft } from "./storage.js";
import { inspector } from "./inspector.js";
import { paper } from "./paper.js";
import { Action, Sketch, start, updateSketch, type Tool } from "./sketch.js";
import { paletteIcon } from "./symbols.js";
import { chipTools } from "./chip-tools.js";

const storageKey = (copy: boolean) => copy ? keys.copy : keys.schematic;

export const restoreSketch = (copy: boolean) => Effect.try(() => {
  const text = browserStorage.getItem(storageKey(copy));
  try {
    const file = text === null ? undefined : readDrawing(JSON.parse(text));
    verifyDependencies(file?.requires ?? []);
    return { ...start(file?.data), copy, stored: text, requires: file?.requires ?? [] };
  } catch (error) {
    return { ...start(), copy, saved: false, recovery: true, stored: text,
      notice: "Restore a backup or missing library in Files. " + String(error).slice(0, 120) };
  }
}).pipe(Effect.orElseSucceed(() => ({
  ...start(), copy, saved: false, notice: "Could not load the saved drawing. Check browser storage.",
})));

const SaveDrawing = Command.make("SaveDrawing", {
  args: { text: Schema.String, copy: Schema.Boolean, stored: Schema.NullOr(Schema.String) },
}, ({ text, copy, stored }) =>
  writeDraft(storageKey(copy), text, stored).pipe(Effect.map(result => Action.Saved({ result, text }))),
);

const Measure = Command.make("MeasurePaper", { args: { delta: Action.cases.View.fields.delta } }, ({ delta }) =>
  Effect.sync(() => {
    const { size, top } = paperSize();
    return delta === 0 ? Action.Fit({ size, top }) : Action.Zoom({ delta, center: { x: size.x / 2, y: top + size.y / 2 } });
  }),
);

const LocatePart = Command.make("LocatePart", { args: { id: Schema.String } }, ({ id }) =>
  Effect.sync(() => Action.Reveal({ id, ...paperSize() })),
);

export function paperSize() {
  const area = document.getElementById("paper");
  const width = area?.clientWidth || window.innerWidth - (window.innerWidth > 780 ? 316 : 0);
  const height = area?.clientHeight || window.innerHeight * (window.innerWidth > 780 ? 1 : 0.69);
  // Keep both editors clear of the palette, even when it wraps onto a second row.
  const top = document.querySelector(".editor .toolstrip")?.getBoundingClientRect().bottom;
  const bottom = document.querySelector(".editor .paper-footer")?.getBoundingClientRect().top;
  const x = Math.max(120, width);
  return top !== undefined && bottom !== undefined
    ? { top, size: { x, y: Math.max(1, Math.min(height, bottom) - top) } }
    : { top: 120, size: { x, y: Math.max(120, height - 200) } };
}

function keyboard(e: Html.KeyPayload) {
  if (e.editable || e.alt || e.composing) return;
  const key = e.key.toLowerCase();
  if (e.ctrl || e.meta) {
    if (key === "z") return e.shift ? Action.Redo() : Action.Undo();
    if (key === "y") return Action.Redo();
    return;
  }
  switch (key) {
    case "escape": return Action.Cancel();
    case "r": return Action.Rotate();
    case "backspace": case "delete": return Action.Delete();
    case "arrowleft": return Action.Nudge({ delta: { x: -20, y: 0 } });
    case "arrowright": return Action.Nudge({ delta: { x: 20, y: 0 } });
    case "arrowup": return Action.Nudge({ delta: { x: 0, y: -20 } });
    case "arrowdown": return Action.Nudge({ delta: { x: 0, y: 20 } });
  }
}

type H = Html.H<Action>;
const tools: readonly [Tool, string][] = [
  ["select", "Select"], ["pan", "Pan"], ["source", "Supply"], ["switch", "Switch"],
  ["resistor", "Resistor"], ["capacitor", "Capacitor"], ["inductor", "Inductor"], ["led", "LED"], ["diode", "Diode"], ["npn", "NPN"],
  ["ic", "74LS00"], ["ic", "NE555"], ["junction", "Junction"],
];

function toolbar(h: H, m: Sketch) {
  return h.div.class("toolstrip").attr("aria-label", "Schematic tools").children(
    ...tools.map(([tool, name]) => {
      const active = m.tool === tool && !m.pending && (tool !== "ic" || (m.custom ?? "74LS00") === name);
      return h.button.attr("aria-pressed", active ? "true" : "false")
        .on("click", name === "NE555" ? Action.PlaceChip({ chip: name }) : Action.Tool({ tool }))
        .children(paletteIcon(h, tool), name);
    }),
    chipTools(h, m.tool === "ic" ? m.custom : null, chip => Action.PlaceChip({ chip })),
  );
}

function prompt(m: Sketch) {
  if (m.notice) return m.notice;
  if (m.meter.picking) return "Click a terminal, wire or junction for the " + m.meter.picking + " lead. Esc cancels.";
  if (m.pending) return "From " + m.pending.from + " · Click to bend, finish at a pin or wire, or press Esc.";
  if (m.tool === "pan") return "Drag the canvas to pan. Press Esc to return to Select.";
  if (m.tool === "junction") return "Click a wire to split it. At a crossing, the dot joins both wires.";
  if (m.tool === "ic" && m.custom) return "Click the grid to place " +
    (typeof m.custom === "string" ? m.custom : m.custom.id) + ". Esc cancels.";
  if (m.tool !== "select") return "Click the grid to place a component. Press Esc to cancel.";
  if (m.drawing.wires.some(w => w.id === m.selected)) return "Drag a square to move a bend. Use Junction to branch a wire.";
  if (m.meter.open) return "Choose Red or Black on the multimeter, then click a pin or wire.";
  if (m.drawing.symbols.length) return "Click two terminal circles to wire. Crossings stay separate without a junction.";
  return "Choose a component above, then click the grid.";
}

function historyButton(h: H, label: string, message: Action, enabled: boolean) {
  const btn = h.button.on("click", message);
  return (enabled ? btn : btn.attr("disabled", "")).children(label);
}

export const Editor = Html.component({ name: "Schematic", props: Sketch, model: Sketch, message: Action }).make({
  init: $ => $.props.drawing.symbols.length ? $.set($.props).run(Measure.make({ delta: 0 })) : $.props,
  subscriptions: $ => $.model.filing ? [] : [HtmlSubscription.onDocument("keydown", keyboard, { preventDefault: true })],
  update: ($, action) => {
    if (action._tag === "View") return $.run(Measure.make({ delta: action.delta }));
    const next = updateSketch($.model, action);
    if (action._tag === "Locate" && $.model.drawing.symbols.some(s => s.part.id === action.id)) {
      return $.set(next).run(LocatePart.make({ id: action.id }));
    }
    if (action._tag === "Imported" || action._tag === "Locate") return $.set(next).run(Measure.make({ delta: 0 }));
    if (next.drawing === $.model.drawing || next.recovery) return next;
    const text = draftText(drawingFile(next.drawing, next.requires));
    if (!text) return { ...$.model, drag: null, notice: tooLarge };
    const save = $.set(next).run(SaveDrawing.make({ text, copy: next.copy, stored: next.stored }));
    return action._tag === "Load" ? save.run(Measure.make({ delta: 0 })) : save;
  },
  view: (h, m) => {
    const { canvas, circuit, report, names, readings } = paper(h, m);
    const empty = !m.drawing.symbols.length && !m.drawing.junctions.length;
    return h.div.class("editor").children(
      canvas,
      h.header.children(
        h.a.class("brand").attr("href", "./").children(h.img.attrs({ src: "/toast.svg", alt: "" }), "Breaded"),
        h.div.class("editor-name").children(m.copy ? "Board copy" : "My schematic", h.small.children(m.saved ? "Local draft" : "Unsaved")),
        h.div.class("edit-actions").children(
          Offline(h, {}),
          Files(h, {
            props: { project: drawingFile(m.drawing, m.requires), copy: m.copy, stored: m.stored },
            onEmit: event => event._tag === "Visible" ? Action.Files({ open: event.open })
              : event._tag === "Place" ? Action.PlaceChip({ chip: event.chip })
              : event.file.kind === "schematic" ? Action.Imported({
                drawing: event.file.data, requires: event.file.requires, stored: event.stored,
              }) : undefined,
          }),
          historyButton(h, "Undo", Action.Undo(), !!m.past.length || !!m.pending),
          historyButton(h, "Redo", Action.Redo(), !!m.future.length),
          historyButton(h, "Clear", Action.Clear(), !empty),
          m.copy ? h.a.class("lesson-link").attr("href", "?editor=board").children("Back to board")
            : h.a.class("lesson-link").attr("href", "./").children("First light"),
        ),
      ),
      h.div.class("overlays").children(
        toolbar(h, m),
        empty && m.tool === "select" ? h.div.class("blank-paper").children(
          h.div.children(paletteIcon(h, "source"), paletteIcon(h, "resistor"), paletteIcon(h, "led")),
          h.h2.children("Build your first circuit"),
          h.p.children("Start with a supply, then add a switch, a resistor and an LED."),
        ) : null,
        h.div.class("paper-footer").children(
          h.span.class("paper-help").attr("role", "status").children(prompt(m)),
          h.div.class("zoom").children(
            h.button.attr("aria-label", "Zoom out").on("click", Action.View({ delta: -0.25 })).children("−"),
            h.span.children(Math.round(m.zoom * 100) + "%"),
            h.button.attr("aria-label", "Zoom in").on("click", Action.View({ delta: 0.25 })).children("+"),
            h.button.on("click", Action.View({ delta: 0 })).children("Fit"),
          ),
        ),
      ),
      inspector(h, m, circuit, report, names, readings),
    );
  },
});
