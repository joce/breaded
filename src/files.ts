/// <reference types="vite/client" />
import { Effect, Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html, HtmlFiles } from "effect/ui/html";
import { Library, emptyLibrary } from "./library.js";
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
  Open: {}, Close: {}, Tab: { library: flag }, Loaded: { library: Library, stored },
  Import: {}, Read: { file: Schema.instanceOf(File) }, Edit: { text }, Save: {},
  Imported: { file: ProjectFile, stored: text }, Saved: { library: Library, stored: text },
  Error: { reason: text }, Copy: {}, Copied: {}, Download: {},
  Recover: { stored },
});
const Events = UiSchema.TaggedEnum({
  Visible: { open: flag }, Imported: { file: ProjectFile, stored: text },
});
const Model = Schema.Struct({
  open: flag, library: flag, importing: flag, json: text, error: text, copied: flag,
  chips: Library, stored, loaded: flag,
});
const initial: typeof Model.Type = {
  open: false, library: false, importing: false, json: "", error: "", copied: false,
  chips: emptyLibrary(), stored: null, loaded: false,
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
      case "Open": return $.set({ ...initial, open: true }).emit(Events.Visible({ open: true }));
      case "Close": return $.set(initial).emit(Events.Visible({ open: false }))
        .run(Command.interrupt(ReadFile)).run(Command.interrupt(LoadLibrary));
      case "Tab": {
        const next = $.set({ ...initial, open: true, library: msg.library }).run(Command.interrupt(ReadFile));
        return msg.library ? next.run(LoadLibrary.make({})) : next.run(Command.interrupt(LoadLibrary));
      }
      case "Loaded": case "Saved":
        return $.evolve({ loaded: true, chips: msg.library, stored: msg.stored, error: "", json: "", importing: false });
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
    const body = () => h.div.class("file-body").children(
      m.importing ? h.p.children("Choose a version 1 file or paste JSON. Import replaces the current " +
        (m.library ? "library." : "draft and clears its undo history.")) :
        h.p.children(m.library ? m.chips.chips.length + " local chip definitions · " +
          (m.chips.chips.map(chip => chip.name).join(", ") || "Import a library to get started.") :
          "Save an independent copy of this " + title.toLowerCase() + " on your device."),
      m.importing ? h.input.attrs({ type: "file", accept: ".json", "aria-label": "Choose file" })
        .on("input", ({ files }) => files[0] ? Msg.Read({ file: files[0] }) : undefined) : null,
      m.importing ? h.textarea.key("input").attr("aria-label", "Import JSON").value(m.json)
        .on("input", ({ value }) => Msg.Edit({ text: value }))
        : h.textarea.key("output").attrs({ "aria-label": "Export JSON", readonly: "" })
          .value(printFile(m.library ? m.chips : project)),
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
      h.dialog.modal(m.open).attr("aria-label", "Files").on("cancel", Msg.Close()).children(
        h.div.class("row").children(h.h2.children("Files"), h.button.on("click", Msg.Close()).children("Close")),
        h.nav.attr("aria-label", "File type").children(tab("Project", false), tab("IC library", true)),
        m.open && (!m.library || m.loaded) ? body() : null,
        m.error ? h.p.class("file-error").attr("role", "alert").children(m.error) : null,
      ),
    );
  },
});
