import * as Schema from "effect/Schema";
import { solve, type Part } from "./dc.js";

// This schema identifies a saved First light experiment, not an arbitrary netlist.
export const Project = Schema.Struct({
  version: Schema.Literal(1),
  volts: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 12 }), Schema.isMultipleOf(0.5)),
  ohms: Schema.Number.check(Schema.isBetween({ minimum: 10, maximum: 1000 }), Schema.isMultipleOf(10)),
  closed: Schema.Boolean,
  reversed: Schema.Boolean,
  view: Schema.Literals(["breadboard", "schematic"]),
});
export type Project = typeof Project.Type;
export const defaults: Project = {
  version: 1, volts: 5, ohms: 330, closed: true, reversed: false, view: "breadboard",
};

export function parseProject(text: string): Project {
  return Schema.decodeUnknownSync(Project)(JSON.parse(text), { onExcessProperty: "error" });
}

export const forwardDrop = 2;

export function evaluate(project: Project) {
  const { volts, ohms, closed, reversed } = project;
  const parts: Part[] = [
    { kind: "source", id: "V1", a: "p", b: "0", volts },
    { kind: "switch", id: "S1", a: "p", b: "s", closed },
    { kind: "resistor", id: "R1", a: "s", b: "a", ohms },
    { kind: "led", id: "D1", a: reversed ? "0" : "a", b: reversed ? "a" : "0", drop: forwardDrop },
  ];
  const result = solve(parts);
  return { project, parts, ...result, lit: result.amps.D1! > 0 };
}

export type Experiment = ReturnType<typeof evaluate>;
