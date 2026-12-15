import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { checkPlaceable } from "./combinational.js";
import { Id } from "./identity.js";
import { Chip, Gate, Library, Pin, checkLibrary, emptyLibrary, modelName } from "./library.js";
import examples from "../examples/models.breaded.json" with { type: "json" };

const Role = Pin.fields.role;
const Op = Gate.fields.op;
const Kind = Schema.Literals(["table", "gates", "counter", "divider", "filter"]);
const labels = { table: "Truth table", gates: "Gates", counter: "Counter", divider: "Divider", filter: "RC filter" };
const presets = checkLibrary(examples).chips;
const template = (id: string) => JSON.stringify(presets.find(c => c.id === id), null, 2);
const text = Schema.String;
const index = Schema.Int;
const DraftPin = Schema.Struct({ key: index, number: text, name: text, role: Role });
const DraftGate = Schema.Struct({ op: Op, left: text, right: text, output: text });
const Model = Schema.Struct({
  id: text, name: text, kind: Kind, pins: Schema.Array(DraftPin), nextKey: index,
  high: Schema.Array(text), gates: Schema.Array(DraftGate),
  counter: text, divider: text, filter: text,
});
type Model = typeof Model.Type;
const Msg = UiSchema.TaggedEnum({
  Identify: { field: Schema.Literals(["id", "name"]), value: text },
  Mode: { kind: Kind }, Toggle: { cell: text },
  Definition: { value: text },
  AddPin: {}, RemovePin: { index }, Pin: { index, pin: DraftPin },
  AddGate: {}, RemoveGate: { index }, Gate: { index, gate: DraftGate },
  Save: {}, Cancel: {},
});
const Events = UiSchema.TaggedEnum({ Save: { chip: Chip }, Cancel: {} });
type H = Html.H<typeof Msg.Type>;

const defaults = { table: "XOR_Table", gates: "XOR_Gates" };
const initial: Model = {
  id: defaults.table, name: "Exclusive OR", kind: "table", nextKey: 6,
  counter: template("Count4"), divider: template("Half"), filter: template("LowPass"),
  pins: [
    { key: 1, number: "1", name: "A", role: "input" },
    { key: 2, number: "2", name: "B", role: "input" },
    { key: 3, number: "3", name: "Y", role: "output" },
    { key: 4, number: "4", name: "GND", role: "ground" },
    { key: 5, number: "8", name: "VCC", role: "power" },
  ],
  high: ["3|1", "3|2"],
  gates: [
    { op: "or", left: "A", right: "B", output: "either" },
    { op: "nand", left: "A", right: "B", output: "notBoth" },
    { op: "and", left: "either", right: "notBoth", output: "Y" },
  ],
};

// The file uses bit strings in physical pin order. Keep each edited cell keyed
// by its output and the set of high inputs so renumbering preserves the logic.
function truthTable(m: Model) {
  const sorted = m.pins.toSorted((a, b) => Number(a.number) - Number(b.number));
  const ins = sorted.filter(p => p.role === "input");
  const outs = sorted.filter(p => p.role === "output");
  const count = 2 ** ins.length;
  const large = ins.length > 8 || count * outs.length > 2048;
  const high = new Set(m.high);
  const rows = m.kind !== "table" || !ins.length || !outs.length || large ? [] :
    Array.from({ length: count }, (_, i) => {
      const inputs = i.toString(2).padStart(ins.length, "0");
      const active = ins.filter((_, j) => inputs[j] === "1").map(p => p.key).sort().join(",");
      const cells = outs.map(p => p.key + "|" + active);
      const outputs = cells.map(cell => high.has(cell) ? "1" : "0").join("");
      return { inputs, cells, outputs };
    });
  return { ins, outs, large, rows };
}

const isId = Schema.is(Id);
const naming = "Start with a letter and use up to 64 letters (A–Z or a–z), digits, hyphens or underscores.";
function assemble(m: Model, library: Library, table: ReturnType<typeof truthTable>): Chip | string {
  if (m.kind !== "table" && m.kind !== "gates") {
    try {
      const value: unknown = JSON.parse(m[m.kind]);
      if (value && typeof value === "object" && "model" in value && value.model && typeof value.model === "object" &&
          (!("version" in value.model) || value.model.version !== 1)) return "Use model version 1 in this template.";
      const chip = checkLibrary({ ...emptyLibrary(), chips: [value] }).chips[0]!;
      if (chip.model.kind !== (m.kind === "counter" ? "machine" : "network")) {
        return "Keep the model type for this template.";
      }
      if (library.chips.some(c => c.id === chip.id)) return "Chip ID " + chip.id + " already exists. Choose another ID.";
      checkPlaceable(chip);
      return chip;
    } catch (error) {
      return error instanceof Error ? error.message.slice(0, 220) : "Check the definition.";
    }
  }
  if (!isId(m.id)) return "Invalid chip ID. " + naming;
  if (library.chips.some(c => c.id === m.id)) return "Chip ID " + m.id + " already exists. Choose another ID.";
  if (!m.name.trim()) return "Give this chip a display name.";
  for (const [i, p] of m.pins.entries()) {
    if (!/^\d+$/.test(p.number) || Number(p.number) < 1 || Number(p.number) > 60)
      return "Pin row " + (i + 1) + " needs a whole number from 1 to 60.";
    if (!isId(p.name)) return "Invalid label for pin " + p.number + ". " + naming;
  }
  if (m.kind === "table" && table.large)
    return "Use up to 8 inputs and 2,048 output cells in a table, or up to 10 inputs with Gates.";
  const gates = m.gates.map(g => ({
    op: g.op, inputs: g.op === "not" ? [g.left] : [g.left, g.right], output: g.output,
  }));
  if (m.kind === "gates") {
    for (const [i, gate] of gates.entries()) {
      if (!gate.inputs.every(isId) || !isId(gate.output))
        return "Gate " + (i + 1) + " needs a name for every signal. " + naming;
    }
  }
  const chip: Chip = {
    id: m.id, name: m.name.trim(),
    pins: m.pins.map(p => ({ name: p.name, number: Number(p.number), role: p.role })),
    model: m.kind === "gates" ? { kind: "gates", gates } :
      { kind: "table", rows: table.rows.map(({ inputs, outputs }) => ({ inputs, outputs })) },
  };
  try {
    checkPlaceable(chip);
    return chip;
  } catch (error) {
    return error instanceof Error ? error.message : "Check the chip definition.";
  }
}

function remove(h: H, label: string, msg: typeof Msg.Type) {
  return h.button.class("cb-remove").attrs({ "aria-label": label, title: label }).on("click", msg).children("×");
}

function pinEditor(h: H, m: Model) {
  return h.section.children(
    h.div.class("cb-bar").children(h.h3.children("Package pins"),
      h.button.class("cb-add").disabled(m.pins.length >= 60).on("click", Msg.AddPin()).children("+ Add pin")),
    h.div.class("cb-pin").children(h.span.children("No."), h.span.children("Label"), h.span.children("Role")),
    ...m.pins.map((pin, index) => {
      const label = "Pin row " + (index + 1);
      const edit = (patch: Partial<typeof pin>) => Msg.Pin({ index, pin: { ...pin, ...patch } });
      return h.div.class("cb-pin").key(String(pin.key)).children(
        h.input.attrs({ "aria-label": label + " number", inputmode: "numeric" })
          .value(pin.number).on("input", ({ value }) => edit({ number: value })),
        h.input.attr("aria-label", label + " label").value(pin.name).on("input", ({ value }) => edit({ name: value })),
        h.select.attr("aria-label", label + " role").value(pin.role)
          .on("input", ({ value }) => Schema.is(Role)(value) ? edit({ role: value }) : undefined)
          .children(...Role.literals.map(r => h.option.attr("value", r).children(r[0]!.toUpperCase() + r.slice(1)))),
        remove(h, "Remove pin " + pin.name, Msg.RemovePin({ index })),
      );
    }),
    h.p.children("Use positions 1–60. Gaps are NC (no connection). Remove both supply pins for ideal power."),
  );
}

function tableEditor(h: H, table: ReturnType<typeof truthTable>) {
  const { ins, outs, rows } = table;
  if (!rows.length) return null;
  return h.div.children(
    h.div.class("cb-scroll").children(
      h.table.attr("aria-label", "Truth table").children(
        h.thead.children(h.tr.children(...[...ins, ...outs].map(p =>
          h.th.attr("scope", "col").children(h.span.children(p.role === "input" ? "In" : "Out"), p.name)))),
        h.tbody.children(...rows.map(({ inputs, cells, outputs }) => h.tr.children(
          ...Array.from(inputs, bit => h.td.children(bit)),
          ...cells.map((cell, i) => h.td.children(h.button.attrs({
            "aria-label": outs[i]!.name + " for " + ins.map((p, j) => p.name + "=" + inputs[j]).join(", "),
            "aria-pressed": outputs[i] === "1" ? "true" : "false",
          }).on("click", Msg.Toggle({ cell })).children(outputs[i]))),
        ))),
      ),
    ),
    h.p.children("Click an output to switch between 0 (low) and 1 (high). Each row shows one input combination."),
  );
}

function gateEditor(h: H, m: Model) {
  return h.div.children(
    h.div.class("cb-gate").children(...["Gate", "In 1", "In 2", "Out"].map(s => h.span.children(s))),
    ...m.gates.map((gate, index) => {
      const label = "Gate " + (index + 1);
      const edit = (patch: Partial<typeof gate>) => Msg.Gate({ index, gate: { ...gate, ...patch } });
      const signal = (field: "left" | "right" | "output", name: string) =>
        h.input.attr("aria-label", label + name).value(gate[field]).on("input", ({ value }) => edit({ [field]: value }));
      return h.div.class("cb-gate").children(
        h.select.attr("aria-label", label + " operation").value(gate.op)
          .on("input", ({ value }) => Schema.is(Op)(value) ? edit({ op: value }) : undefined)
          .children(...Op.literals.map(op => h.option.attr("value", op).children(op.toUpperCase()))),
        signal("left", " input 1"), gate.op === "not" ? h.span.children("—") : signal("right", " input 2"),
        signal("output", " output"), remove(h, "Remove gate " + (index + 1), Msg.RemoveGate({ index })),
      );
    }),
    h.button.class("cb-add").disabled(m.gates.length >= 256).on("click", Msg.AddGate()).children("+ Add gate"),
    h.p.children("Read a pin or another gate’s output by name. Give internal signals their own names. Drive each output pin once."),
  );
}

function preview(h: H, chip: Chip | string) {
  if (typeof chip === "string") return null;
  const { model } = chip;
  const row = (left: string, right: string) => h.div.class("cb-pair").children(h.strong.children(left), h.span.children(right));
  const pins = chip.pins.toSorted((a, b) => a.number - b.number);
  return h.section.class("cb-preview").children(
    h.h3.children(chip.name),
    h.p.children(chip.id + " · " + modelName(chip)),
    ...pins.map(p => row(p.number + "  " + p.name, p.role)),
    model.kind === "machine" ? h.section.children(
      h.p.children(model.reset + " high sets " + model.initial + ". A rising edge on " + model.clock + " follows the next state."),
      row("State", "Next by input"),
      ...model.states.slice(0, 32).map(s => row(s.bits, s.next.join("  "))),
      model.states.length > 32 ? h.p.children("Showing the first 32 states.") : null,
    ) : model.kind === "network" ? h.section.children(
      h.p.children("Each line connects two points inside the package."),
      ...model.branches.map(b => row(b.id + "  " + b.a + " → " + b.b,
        b.kind === "resistor" ? b.ohms + " Ω" : b.kind === "capacitor" ? b.farads + " F" : b.henries + " H")),
    ) : null,
  );
}

export const ChipBuilder = Html.component({
  name: "ChipBuilder", props: Schema.Struct({ library: Library }), model: Model, message: Msg, events: Events,
}).make({
  init: () => initial,
  update: ($, msg) => {
    const m = $.model;
    switch (msg._tag) {
      case "Identify": return { ...m, [msg.field]: msg.value };
      case "Mode": return { ...m, kind: msg.kind, id: Object.values(defaults).includes(m.id) &&
        (msg.kind === "table" || msg.kind === "gates") ? defaults[msg.kind] : m.id };
      case "Definition": return m.kind === "table" || m.kind === "gates" ? m : { ...m, [m.kind]: msg.value };
      case "Toggle": return $.evolve({ high: m.high.includes(msg.cell) ?
        m.high.filter(c => c !== msg.cell) : [...m.high, msg.cell] });
      case "AddPin": {
        if (m.pins.length >= 60) return m;
        let n = 1;
        while (m.pins.some(p => Number(p.number) === n)) n++;
        const pin = { key: m.nextKey, number: String(n), name: "P" + n, role: "input" as const };
        return $.evolve({ pins: [...m.pins, pin], nextKey: m.nextKey + 1 });
      }
      case "Pin": return $.evolve({ pins: m.pins.with(msg.index, msg.pin) });
      case "RemovePin": return $.evolve({ pins: m.pins.toSpliced(msg.index, 1) });
      case "AddGate": return $.evolve({ gates: [...m.gates, { op: "and", left: "", right: "", output: "" }] });
      case "Gate": return $.evolve({ gates: m.gates.with(msg.index, msg.gate) });
      case "RemoveGate": return $.evolve({ gates: m.gates.toSpliced(msg.index, 1) });
      case "Cancel": return $.emit(Events.Cancel());
      case "Save": {
        const chip = assemble(m, $.props.library, truthTable(m));
        return typeof chip === "string" ? m : $.emit(Events.Save({ chip }));
      }
    }
  },
  view: (h, m) => {
    const table = truthTable(m);
    const chip = assemble(m, h.props.library, table);
    const simple = m.kind === "table" || m.kind === "gates";
    const field = (label: string, field: "id" | "name") => h.label.children(label,
      h.input.value(m[field]).on("input", ({ value }) => Msg.Identify({ field, value })));
    return h.div.class("chip-builder").children(
      h.div.class("cb-bar cb-types").children(...Kind.literals.map(kind =>
        h.button.class("cb-mode").attr("aria-pressed", m.kind === kind ? "true" : "false")
          .on("click", Msg.Mode({ kind })).children(labels[kind]))),
      simple ? h.div.class("cb-columns").children(field("Chip ID", "id"), field("Display name", "name")) : null,
      m.kind === "table" || m.kind === "gates" ? h.div.class("cb-columns").children(pinEditor(h, m),
        h.section.children(
          m.kind === "table" ? tableEditor(h, table) : gateEditor(h, m),
        ),
      ) : h.div.class("cb-columns cb-advanced").children(
        h.label.children("Chip definition · JSON", h.textarea.key(m.kind).attr("spellcheck", "false").value(m[m.kind])
          .on("input", ({ value }) => Msg.Definition({ value }))),
        h.div.children(h.p.children("Edit the example or save it as shown. Change its id to make another version."), preview(h, chip)),
      ),
      h.div.class("cb-footer").children(
        typeof chip === "string" ? h.div.attr("role", "alert").children(chip)
          : h.span.children("Save " + chip.id + " in the local IC library."),
        h.button.on("click", Msg.Cancel()).children("Cancel"),
        h.button.class("primary").disabled(typeof chip === "string").on("click", Msg.Save()).children("Save chip"),
      ),
    );
  },
});
