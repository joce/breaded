/// <reference types="vite/client" />
import { Effect, Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html, HtmlFiles } from "effect/ui/html";
import { Chip, Library, emptyLibrary, modelName } from "./library.js";
import { ChipBuilder } from "./chip-builder.js";
import { checkPlaceable } from "./combinational.js";
import { compareChips } from "./compare.js";
import { prepareOffline } from "./offline.js";
import { ProjectFile, importFile, maxBytes, printFile, readLibrary } from "./portable.js";
import { browserStorage, keys } from "./storage.js";

const flag = Schema.Boolean;
const text = Schema.String;
const stored = Schema.NullOr(text);
const Slot = Schema.Literals(["board", "schematic", "copy", "library"]);
const Status = UiSchema.TaggedEnum({ Ready: { ok: flag } });
const Register = Command.make("PrepareOffline", { args: {} }, () =>
  prepareOffline.pipe(Effect.map(ok => Status.Ready({ ok }))),
);

export const Offline = Html.component({ name: "Offline", model: Schema.NullOr(flag), message: Status }).make({
  init: $ => import.meta.env.PROD ? $.set(null).run(Register.make({})) : null,
  update: (_, msg) => msg.ok,
  view: (h, ready) => h.span.class("offline").attr("role", "status").children(
    !import.meta.env.PROD ? "Development" : ready === null ? "Preparing offline…" : ready ? "Offline ready" : "Online only",
  ),
});

const Msg = UiSchema.TaggedEnum({
  Build: {}, CancelBuild: {}, Create: { chip: Chip }, Place: { index: Schema.Int },
  Choose: { side: Schema.Literals(["left", "right"]), value: text }, Compare: {},
  Open: {}, Close: {}, Tab: { library: flag }, Loaded: { library: Library, stored },
  Import: {}, Read: { file: Schema.instanceOf(File) }, Edit: { text }, Save: {},
  Imported: { file: ProjectFile, stored: text }, Saved: { library: Library, stored: text },
  Error: { reason: text }, Copy: {}, Copied: {}, Download: {},
  Recover: { stored },
});
const Events = UiSchema.TaggedEnum({
  Place: { chip: Chip },
  Visible: { open: flag }, Imported: { file: ProjectFile, stored: text },
});
const Model = Schema.Struct({
  open: flag, library: flag, importing: flag, json: text, error: text, copied: flag,
  chips: Library, stored, loaded: flag, building: flag,
  left: text, right: text, compared: flag,
});
const initial: typeof Model.Type = {
  open: false, library: false, importing: false, json: "", error: "", copied: false,
  chips: emptyLibrary(), stored: null, loaded: false, building: false, left: "", right: "", compared: false,
};

const LoadLibrary = Command.make("ReadLibrary", { args: {} }, () =>
  Effect.try(() => readLibrary()).pipe(Effect.match({
    onSuccess: data => Msg.Loaded(data),
    onFailure: () => {
      try { return Msg.Recover({ stored: browserStorage.getItem(keys.library) }); }
      catch { return Msg.Error({ reason: "Browser storage is unavailable." }); }
    },
  })),
);
const ReadFile = Command.make("ReadCircuitFile", { args: { file: Schema.instanceOf(File) }, mode: "switch" }, ({ file }) =>
  HtmlFiles.readAsText(file).pipe(Effect.match({
    onSuccess: value => Msg.Edit({ text: value }),
    onFailure: () => Msg.Error({ reason: "Could not read this file." }),
  })),
);
const Import = Command.make("ImportDocument", { args: { slot: Slot, text, stored } }, args =>
  importFile(args.slot, args.text, args.stored).pipe(Effect.match({
    onSuccess: ({ file, stored }) => file.kind === "library" ? Msg.Saved({ library: file, stored }) : Msg.Imported({ file, stored }),
    onFailure: error => Msg.Error({ reason: error.message.slice(0, 300) }),
  })),
);
const Copy = Command.make("CopyDocument", { args: { text } }, args =>
  Effect.tryPromise(() => navigator.clipboard.writeText(args.text)).pipe(Effect.match({
    onSuccess: () => Msg.Copied(),
    onFailure: () => Msg.Error({ reason: "Select the text above and copy it manually." }),
  })),
);
const Download = Command.make("DownloadDocument", { args: { text, name: text } }, args =>
  HtmlFiles.download(new File([args.text], args.name + ".breaded.json", {
    type: "application/json",
  })).pipe(Effect.as(Component.noop)),
);

export const Files = Html.component({
  name: "Files", props: Schema.Struct({ project: ProjectFile, copy: flag, stored }), model: Model, message: Msg, events: Events,
}).make({
  init: () => initial,
  update: ($, msg) => {
    const m = $.model;
    const slot = m.library ? "library" : $.props.copy ? "copy" : $.props.project.kind;
    const contents = () => printFile(m.library ? m.chips : $.props.project);
    switch (msg._tag) {
      case "Build": return $.evolve({ building: true, error: "", copied: false });
      case "Choose": return { ...m, [msg.side]: msg.value, compared: false };
      case "Compare": return $.evolve({ compared: true, error: "" });
      case "CancelBuild": return $.evolve({ building: false, error: "" });
      case "Create": {
        const library = { ...m.chips, chips: [...m.chips.chips, msg.chip] };
        return $.run(Import.make({ slot: "library", text: JSON.stringify(library), stored: m.stored }));
      }
      case "Place": {
        const chip = m.chips.chips[msg.index];
        if (!chip) return m;
        try { checkPlaceable(chip); }
        catch (error) { return $.evolve({ error: error instanceof Error ? error.message : "Invalid IC." }); }
        return $.set(initial).emit(Events.Place({ chip }));
      }
      case "Open": return $.set({ ...initial, open: true }).emit(Events.Visible({ open: true }));
      case "Close": return $.set(initial).emit(Events.Visible({ open: false }))
        .run(Command.interrupt(ReadFile)).run(Command.interrupt(LoadLibrary));
      case "Tab": {
        const next = $.set({ ...initial, open: true, library: msg.library }).run(Command.interrupt(ReadFile));
        return msg.library ? next.run(LoadLibrary.make({})) : next.run(Command.interrupt(LoadLibrary));
      }
      case "Loaded": case "Saved":
        const choices = combinational(msg.library);
        return $.evolve({ loaded: true, chips: msg.library, stored: msg.stored, error: "", json: "", importing: false,
          building: false, copied: false, compared: false,
          left: choices[0]?.id ?? "", right: choices[1]?.id ?? "" });
      case "Recover": return $.evolve({ loaded: true, stored: msg.stored, importing: true,
        error: "The local library is unreadable. Import a backup to replace it." });
      case "Import": return $.evolve({ importing: true, error: "", json: "", copied: false });
      case "Read": return msg.file.size <= maxBytes
        ? $.evolve({ json: "", error: "" }).run(ReadFile.make({ file: msg.file }))
        : $.evolve({ json: "", error: "Choose a file up to 2 MiB." }).run(Command.interrupt(ReadFile));
      case "Edit": return $.evolve({ json: msg.text, error: "" }).run(Command.interrupt(ReadFile));
      case "Save": return $.run(Import.make({ slot, text: m.json, stored: m.library ? m.stored : $.props.stored }));
      case "Imported": return $.set(initial).emit(Events.Imported({ file: msg.file, stored: msg.stored }));
      case "Error": return $.evolve({ error: msg.reason });
      case "Copy": return $.run(Copy.make({ text: contents() }));
      case "Copied": return $.evolve({ copied: true });
      case "Download": return $.run(Download.make({ text: contents(), name: slot }));
    }
  },
  view: (h, m) => {
    const project = h.props.project;
    const title = m.library ? "IC library" : project.kind === "board" ? "Breadboard" : "Schematic";
    const tab = (label: string, library: boolean) => h.button.attr("aria-pressed", m.library === library ? "true" : "false")
      .on("click", Msg.Tab({ library })).children(label);
    const canPlace = project.kind !== "board" || project.data.boards.length > 0;
    const comparison = () => {
      if (!m.compared) return null;
      try {
        const { left, right, rows, matches } = compareChips(m.chips, m.left, m.right);
        const mismatch = rows.find(row => row.left !== row.right);
        return h.div.attr("role", "status").children(
          h.p.children(left + " and " + right + " match on " + matches + " of " + rows.length + " inputs."),
          mismatch ? h.p.class("file-error").children("At " + mismatch.inputs + ", " + left + " gives " +
            mismatch.left + " and " + right + " gives " + mismatch.right + ".") : null,
          h.div.class("cb-scroll").children(h.table.children(
            h.thead.children(h.tr.children(h.th.children("Inputs"), h.th.children(left), h.th.children(right))),
            h.tbody.children(...rows.map(row => h.tr.class(row.left !== row.right ? "mismatch" : "").children(
              h.td.children(row.inputs), h.td.children(row.left), h.td.children(row.right),
            ))),
          )),
        );
      } catch (error) {
        return h.p.class("file-error").attr("role", "alert").children(error instanceof Error ? error.message : "Comparison failed.");
      }
    };
    const choice = (side: "left" | "right", label: string) =>
      h.select.attr("aria-label", label).value(m[side]).on("input", ({ value }) => Msg.Choose({ side, value })).children(
        ...combinational(m.chips).map(chip => h.option.attr("value", chip.id).children(chip.id)));
    const library = () => h.section.class("chip-shelf").children(
      h.div.class("row").children(
        h.strong.children(m.chips.chips.length + " saved locally"),
        h.button.class("primary").on("click", Msg.Build()).children("Create chip"),
      ),
      h.p.children(!m.chips.chips.length ? "Start with an XOR, a two-bit counter, a divider or an RC filter."
        : !canPlace ? "Add a breadboard to place a chip." : "Placed chips keep their current definition in the project."),
      ...m.chips.chips.map((chip, index) => {
        const button = h.button.attr("aria-label", "Place " + chip.id).on("click", Msg.Place({ index }));
        return h.div.class("chip-item").children(
          h.div.children(h.strong.children(chip.id), h.span.children(chip.name),
            h.small.children(modelName(chip) + " · " + chip.pins.length + " assigned pins")),
          (canPlace ? button : button.attr("disabled", "")).children("Place"),
        );
      }),
      combinational(m.chips).length < 2 ? null : h.section.class("compare-chips").children(
        h.strong.children("Compare two chips"),
        h.p.children("Compare all binary combinations in ascending pin order. Power and ground are excluded."),
        h.div.class("compare-options").children(
          choice("left", "First chip"), choice("right", "Second chip"),
          h.button.class("primary").on("click", Msg.Compare()).children("Compare"),
        ), comparison(),
      ),
    );
    const body = () => h.div.class("file-body").children(
      m.importing ? h.p.children("Choose a version 1 file or paste JSON. Import replaces the current " +
        (m.library ? "library." : "draft and clears its undo history.")) :
        m.library ? library() : h.p.children("Save an independent copy of this " + title.toLowerCase() + " on your device."),
      m.importing ? h.input.attrs({ type: "file", accept: ".json", "aria-label": "Choose file" })
        .on("input", ({ files }) => files[0] ? Msg.Read({ file: files[0] }) : undefined) : null,
      m.importing ? h.textarea.key("input").attr("aria-label", "Import JSON").value(m.json)
        .on("input", ({ value }) => Msg.Edit({ text: value }))
        : m.library ? h.details.class("library-text").children(h.summary.children("Library JSON"),
          h.textarea.key("library").attrs({ "aria-label": "Export JSON", readonly: "" }).value(printFile(m.chips)))
        : h.textarea.key("output").attrs({ "aria-label": "Export JSON", readonly: "" }).value(printFile(project)),
      h.div.class("row").children(
        m.importing ? h.button.on("click", Msg.Tab({ library: m.library })).children("Cancel import")
          : h.button.on("click", Msg.Import()).children("Import…"),
        m.importing ? null : h.button.on("click", Msg.Copy()).children(m.copied ? "Copied" : "Copy JSON"),
        m.importing ? h.button.class("primary").on("click", Msg.Save()).children(m.library ? "Import IC library" : "Import " + title.toLowerCase())
          : h.button.class("primary").on("click", Msg.Download()).children("Download"),
      ),
    );
    return h.div.class("file-controls").children(
      h.button.on("click", Msg.Open()).children("Files"),
      h.dialog.class(m.building ? "building" : "").modal(m.open).attr("aria-label", "Files").on("cancel", Msg.Close()).children(
        h.div.class("row").children(h.h2.children(m.building ? "Create chip" : "Files"), h.button.on("click", Msg.Close()).children("Close")),
        m.building ? null : h.nav.attr("aria-label", "File type").children(tab("Project", false), tab("IC library", true)),
        m.building ? ChipBuilder(h, { props: { library: m.chips },
          onEmit: event => event._tag === "Save" ? Msg.Create({ chip: event.chip }) : Msg.CancelBuild(),
        }) : m.open && (!m.library || m.loaded) ? body() : null,
        m.error ? h.p.class("file-error").attr("role", "alert").children(m.error) : null,
      ),
    );
  },
});

function combinational({ chips }: Library) {
  return chips.filter(c => c.model.kind === "table" || c.model.kind === "gates");
}
