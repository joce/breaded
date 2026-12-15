import type { Library } from "./library.js";
import { compileChip } from "./combinational.js";

/** Compare behavior in ascending signal-pin order, independent of labels. */
export function compareChips(library: Library, left: string, right: string) {
  function get(id: string) {
    const chip = library.chips.find(c => c.id === id);
    if (!chip) throw new Error("Unknown chip " + id + ".");
    return compileChip(chip);
  }
  if (left === right) throw new Error("Choose two different chips.");
  const a = get(left), b = get(right);
  if (a.inputs.length !== b.inputs.length || a.outputs.length !== b.outputs.length) {
    throw new Error("Choose chips with matching input and output counts.");
  }
  const rows = Array.from({ length: 2 ** a.inputs.length }, (_, index) => {
    const inputs = index.toString(2).padStart(a.inputs.length, "0");
    const levels = Array.from(inputs, bit => bit === "1" ? "1" as const : "0" as const);
    return { inputs, left: a.evaluate(levels).join(""), right: b.evaluate(levels).join("") };
  });
  return { left, right, matches: rows.filter(row => row.left === row.right).length, rows };
}
