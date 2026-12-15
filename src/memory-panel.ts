import { Effect, Schema } from "effect";
import { Command, Component, UiSchema } from "effect/ui";
import { Html, HtmlFiles } from "effect/ui/html";
import { Device } from "./circuit.js";
import { keptImage } from "./digital.js";
import { capacity, fromBinary, parseHex, setByte, toBinary } from "./memory.js";

const text = Schema.String;
const chip = { id: text, kind: Schema.Literals(["RAM16", "EEPROM256"]), image: text };
const Props = Schema.Struct({
  ...chip,
  circuit: Schema.Struct({
    parts: Schema.Array(Device), connections: Schema.Record(text, text), selection: Schema.NullOr(text),
  }),
});
const State = Schema.Struct({
  address: text, byte: text, until: text, error: text, status: text, pending: text, input: Schema.Int,
});
const Msg = UiSchema.TaggedEnum({
  Reset: {}, Refresh: {}, Address: { value: text }, Byte: { value: text }, Time: { value: text },
  Set: {}, Keep: {}, Read: { file: Schema.instanceOf(File) }, Loaded: { image: text }, Error: { reason: text },
  Download: { binary: Schema.Boolean },
});
const Events = UiSchema.TaggedEnum({ Program: { image: text } });

const Read = Command.make("ReadMemoryImage", {
  args: { file: Schema.instanceOf(File), kind: chip.kind }, mode: "switch",
}, ({ file, kind }) =>
  HtmlFiles.readAsBytes(file).pipe(
    Effect.flatMap(bytes => Effect.try(() => file.name.toLowerCase().endsWith(".bin")
      ? fromBinary(kind, bytes) : parseHex(kind, new TextDecoder().decode(bytes)))),
    Effect.match({
      onSuccess: image => Msg.Loaded({ image }),
      onFailure: error => Msg.Error({ reason: error instanceof HtmlFiles.FileReadError
        ? "Could not read this file." : error.cause instanceof Error ? error.cause.message : "Invalid image." }),
    }),
  ));

const Download = Command.make("DownloadMemoryImage", { args: { ...chip, binary: Schema.Boolean } },
  ({ id, kind, image, binary }) => {
    const file = binary
      ? new File([new Uint8Array(toBinary(kind, image))], id + ".bin", { type: "application/octet-stream" })
      : new File([image.match(/.{32}/g)!.join("\n") + "\n"], id + ".hex", { type: "text/plain" });
    return HtmlFiles.download(file).pipe(Effect.as(Component.noop));
  });

const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");
const number = (s: string) => /^[0-9a-f]{1,2}$/i.test(s) ? parseInt(s, 16) : NaN;
const byteAt = (image: string, address: number) => image.slice(address * 2, address * 2 + 2);
const initial = (image: string) => ({
  address: "00", byte: byteAt(image, 0), until: "200", status: "", error: "", pending: "", input: 0,
});
const page = 32;

export const MemoryPanel = Html.component({
  name: "MemoryPanel", props: Props, model: State, message: Msg, events: Events,
}).make({
  init: $ => initial($.props.image),
  onPropsChange: (next, last) => next.id !== last.id || next.kind !== last.kind ? Msg.Reset()
    : next.image !== last.image ? Msg.Refresh() : undefined,
  update: ($, msg) => {
    const { id, kind, image, circuit } = $.props;
    const m = $.model;
    const address = number(m.address);
    const fail = (error: string) => $.evolve({ error, status: "" }).run(Command.interrupt(Read));
    const program = (value: string, status: string) => {
      const next = $.evolve({ error: "", status: value === image ? "No bytes changed." : status,
        pending: value === image ? "" : value }).run(Command.interrupt(Read));
      return value === image ? next : next.emit(Events.Program({ image: value }));
    };
    switch (msg._tag) {
      case "Reset": return $.set(initial(image)).run(Command.interrupt(Read));
      case "Refresh": return $.evolve({ error: "", status: m.pending === image ? m.status : "", pending: "",
        byte: byteAt(image, address) }).run(Command.interrupt(Read));
      case "Address": return $.evolve({ address: msg.value, byte: byteAt(image, number(msg.value)), error: "", status: "" });
      case "Byte": return $.evolve({ byte: msg.value, error: "", status: "" }).run(Command.interrupt(Read));
      case "Time": return $.evolve({ until: msg.value, error: "", status: "" });
      case "Set": {
        if (!(address < capacity(kind))) return fail("Enter a hex address from 00 to " + hex(capacity(kind) - 1) + ".");
        const byte = number(m.byte);
        if (!Number.isFinite(byte)) return fail("Enter a hex byte from 00 to FF.");
        return program(setByte(kind, image, address, byte), "Byte set.");
      }
      case "Keep": {
        const until = Number(m.until);
        if (!m.until || !Number.isSafeInteger(until) || until < 0) return fail("Use a whole number of ns from 0.");
        try {
          return program(keptImage(circuit, until, id), "Kept writes through " + until + " ns.");
        } catch (error) {
          return fail(error instanceof Error ? error.message : "Could not trace this circuit.");
        }
      }
      case "Read": {
        // Remount even on failure so a corrected file with the same name can be selected.
        const input = m.input + 1;
        const error = !/\.(bin|hex)$/i.test(msg.file.name) ? "Choose a .bin or .hex file."
          : msg.file.size > 8192 ? "Choose a memory image up to 8 KiB." : "";
        if (error) return $.evolve({ input, error, status: "" }).run(Command.interrupt(Read));
        return $.evolve({ input, error: "", status: "Reading…" }).run(Read.make({ file: msg.file, kind }));
      }
      case "Loaded": return program(msg.image, "Image loaded.");
      case "Error": return fail(msg.reason);
      case "Download": return $.run(Download.make({ id, kind, image, binary: msg.binary }));
    }
  },
  view: (h, m) => {
    const { id, kind, image } = h.props;
    const size = capacity(kind);
    const selected = number(m.address);
    const first = selected < size ? selected - selected % page : 0;
    const cell = (address: number) => {
      const value = hex(address), byte = byteAt(image, address);
      const label = "Address " + value + " · " + byte + " hex · " + number(byte) + " decimal";
      return h.button.attrs({ "aria-label": label, title: label, "aria-pressed": selected === address ? "true" : "false" })
        .on("click", Msg.Address({ value })).children(byte);
    };
    return h.section.class("memory").attr("aria-label", id + " memory").children(
      h.div.class("row").children(h.strong.children("Initial image"), h.small.children(size + " bytes · hex")),
      h.div.class("memory-bank").children(
        size > page ? h.select.attr("aria-label", "Address range").value(String(first))
          .on("input", ({ value }) => Msg.Address({ value: hex(Number(value)) })).children(
            ...Array.from({ length: size / page }, (_, i) => h.option.attr("value", String(i * page))
              .children(hex(i * page) + " – " + hex((i + 1) * page - 1))),
          ) : null,
        ...Array.from({ length: Math.min(page, size) / 8 }, (_, row) => {
          const start = first + row * 8;
          return h.div.children(h.span.children(hex(start)), ...Array.from({ length: 8 }, (_, i) => cell(start + i)));
        }),
      ),
      h.form.on("submit", Msg.Set()).children(
        h.label.children("Address", h.input.attrs({ spellcheck: "false", autocomplete: "off" }).value(m.address)
          .on("input", ({ value }) => Msg.Address({ value }))),
        h.label.children("Byte", h.input.attrs({ spellcheck: "false", autocomplete: "off" }).value(m.byte)
          .on("input", ({ value }) => Msg.Byte({ value }))),
        h.button.class("primary").attr("type", "submit").children("Set byte"),
      ),
      h.form.on("submit", Msg.Keep()).children(
        h.label.children("Run to (ns)", h.input.attrs({ type: "number", min: "0", step: "1" }).value(m.until)
          .on("input", ({ value }) => Msg.Time({ value }))),
        h.button.attr("type", "submit").children("Keep writes"),
      ),
      h.details.children(
        h.summary.children("Load or download image"),
        h.p.children("Load " + size + " bytes as raw .bin or plain .hex to replace the initial image. Undo restores it."),
        h.input.key(String(m.input)).attrs({ type: "file", accept: ".bin,.hex", "aria-label": "Load memory image" })
          .on("input", ({ files }) => files[0] ? Msg.Read({ file: files[0] }) : undefined),
        h.div.class("memory-files").children(
          h.button.on("click", Msg.Download({ binary: true })).children("Download .bin"),
          h.button.on("click", Msg.Download({ binary: false })).children("Download .hex"),
        ),
      ),
      m.error ? h.p.class("file-error").attr("role", "alert").children(m.error)
        : m.status && !m.pending ? h.p.attr("role", "status").children(m.status) : null,
      h.details.children(
        h.summary.children("Wiring and timing"),
        h.p.children("Connect pin 24 to 5 V and pin 12 to ground. Read with /CS and /OE low and /WE high. Data appears after 20 ns."),
        h.p.children("With /CS low, /OE high and WP low, raising /WE writes the byte. WP high blocks circuit writes. You can still edit the initial image here."),
        h.p.children("Each run starts from this image. Keep writes runs the circuit from zero and saves the resulting bytes as its next starting point."),
      ),
    );
  },
});
