import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import { keys, type StoragePort } from "./storage.js";
import { solve } from "./dc.js";
import { netlist } from "./circuit.js";
import { buildLesson } from "./first-light.js";
export { forwardDrop } from "./first-light.js";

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

// A null project suppresses the startup save. Preserve the exact value we
// read so a subsequent edit or backup import can safely replace it.
export function restoreLesson(storage: StoragePort) {
  return Effect.try(() => storage.getItem(keys.lesson)).pipe(
    Effect.flatMap(stored => Effect.try(() => ({ project: stored === null ? defaults : parseProject(stored), stored }))
      .pipe(Effect.orElseSucceed(() => ({ project: null, stored })))),
    Effect.orElseSucceed(() => ({ project: null, stored: null })),
  );
}

export function evaluate(project: Project) {
  const parts = netlist(buildLesson(project));
  const result = solve(parts);
  return { project, parts, ...result, lit: result.amps.D1! > 0 };
}

export type Experiment = ReturnType<typeof evaluate>;
