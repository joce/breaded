import type { Html } from "effect/ui/html";
import type { Analysis } from "./bench-canvas.js";
import { sevenSegment } from "./segment-art.js";
import { Act, type Workbench } from "./workbench.js";

const hex = (n: number, size = 2) => n < 0 ? "?".repeat(size) : n.toString(16).toUpperCase().padStart(size, "0");

function explain(instruction: number) {
  const operand = "RAM[" + hex(instruction & 15, 1) + "]";
  switch (instruction >> 4) {
    case -1: return "Unknown instruction";
    case 1: return "Load " + operand + " into A";
    case 2: return "Add " + operand + " to A";
    case 3: return "Store A in " + operand;
    case 4: return "Copy A to OUT";
    case 15: return "Halt";
    default: return "No operation";
  }
}

export function computerPanel(h: Html.H<Act>, m: Workbench, analysis: Analysis) {
  const { computer, report } = analysis;
  if (!computer) return null;
  const note = (text: string) => h.p.class("wiring-note").children(text);
  if (typeof computer === "string") return note(computer);
  const { steps } = computer;
  const index = Math.min(m.instruction, steps.length - 1);
  const s = steps[index]!, previous = steps[index - 1];
  const seek = (label: string, target: number, primary = false) => {
    const button = h.button.class(primary ? "primary" : "").on("click", Act.Instruction({ step: target }));
    return (target === index || target < 0 || target >= steps.length ? button.attr("disabled", "") : button).children(label);
  };
  const register = (label: string, value: number, last?: number) =>
    h.span.children(label, h.strong.class(last !== undefined && last !== value ? "changed" : "").children(hex(value)));
  const fault = computer.diagnostics.find(d => {
    if (d.part === "RAM" && d.pin === "RAM.11" && d.code === "Indeterminate") return report.logic?.memory?.invalid;
    return !("time" in d) || typeof d.time !== "number" || d.time <= s.time;
  });
  return h.section.class("computer").attr("aria-label", "8-bit computer").children(
    h.div.class("row").children(h.strong.children("8-bit computer"),
      h.span.children(s.halted ? "Halted" : index === steps.length - 1 ? "Trace complete" : "Step " + index)),
    h.div.class("cpu-screen").children(
      h.div.class("cpu-readout").children(
        h.div.attrs({ role: "img", "aria-label": "Displays " + s.display }).children(
          ...["UpperDigit", "LowerDigit"].map(id => h.svg.attrs({ viewBox: "-32 -48 64 96", "aria-hidden": "true" })
            .children(sevenSegment(h, report.logic?.displays?.[id]?.lit ?? "")))),
        register("PC", s.pc, previous?.pc), register("A", s.a, previous?.a),
        register("B", s.b, previous?.b), register("OUT", s.out, previous?.out),
      ),
      h.div.class("cpu-next").children(hex(s.instruction) + " · " + explain(s.instruction)),
      h.div.class("cpu-ram").attr("aria-label", "RAM in hex").children(
        ...Array.from({ length: 16 }, (_, i) => {
          const byte = s.ram.slice(2 * i, 2 * i + 2) || "??";
          const changed = previous && previous.ram.slice(2 * i, 2 * i + 2) !== byte;
          const selected = s.instruction >= 16 && s.instruction < 64 && (s.instruction & 15) === i;
          return h.span.attr("title", "RAM[" + hex(i, 1) + "]").class(changed ? "changed" : selected ? "operand" : "").children(byte);
        }),
      ),
      h.div.class("row").children(h.span.children("RAM 0–F · hex"), h.span.children(s.time + " ns")),
    ),
    h.div.class("cpu-actions").children(
      seek("Step instruction", index + 1, true), seek("Run to halt", steps.length - 1),
      seek("Step back", index - 1), seek("Restart", 0),
    ),
    fault ? note("Trace · " + fault.message) : null,
    hex(s.out) !== s.display ? note("The lit segments differ from OUT. Check the decoders and resistors.") : null,
    h.details.children(h.summary.children("Follow a byte"),
      h.p.children("PC selects the next instruction in Program. The highlighted RAM byte feeds B before a load or add. Changed registers and writes light up in amber."),
      h.p.children("Try changing RAM byte 03 to 01. Step through the second addition. What should OUT show?"),
      h.p.children("The controls replay up to 16 instructions from the saved images. Editing the board restarts the trace. The meter shows startup DC. Pin levels and displays follow the selected step."),
      h.p.children("Instruction names assume the original Control image. The chip wiring determines the actual result."),
    ),
  );
}
