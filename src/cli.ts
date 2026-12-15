import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { traceBoard } from "./board.js";
import { analyzeBench } from "./bench.js";
import { drawingFile, readBoard, readDrawing } from "./portable.js";
import { fromBoard } from "./convert.js";
import { edit, emptyCircuit, inspect } from "./circuit.js";
import { compileDrawing, nets } from "./drawing.js";
import { defaults, evaluate, parseProject } from "./lesson.js";

const attempt = <A>(task: () => A) => Effect.try({
  try: task,
  catch: cause => cause instanceof Error ? cause : new Error(String(cause)),
});

const run = Effect.gen(function* () {
  const args = process.argv.slice(2);
  const mode = args[0]?.startsWith("--") ? args.shift() : undefined;
  if (args.length > 1 || (mode && !args.length)) {
    return yield* Effect.fail(new Error("Expected one JSON argument or - for stdin."));
  }
  const input = args[0] === "-" ? yield* attempt(() => readFileSync(0, "utf8")) : args[0];
  if (input === undefined) return evaluate(defaults);
  if (mode === "--trace") return yield* attempt(() => traceBoard(JSON.parse(input)));
  if (mode === "--bench") return yield* attempt(() => analyzeBench(readBoard(JSON.parse(input)).data));
  if (mode === "--convert") return yield* attempt(() => {
    const value = JSON.parse(input);
    const { data, requires } = readBoard(value);
    const drawing = fromBoard(data);
    return value.kind === "board" ? drawingFile(drawing, requires) : drawing;
  });
  if (mode === "--schematic") return yield* attempt(() => {
    const drawing = readDrawing(JSON.parse(input)).data;
    const circuit = compileDrawing(drawing);
    return { circuit, nets: nets(drawing), ...inspect(circuit) };
  });
  if (mode === "--commands") {
    const commands: unknown = yield* attempt(() => JSON.parse(input));
    const circuit = yield* edit(emptyCircuit(), commands);
    return { circuit, ...inspect(circuit) };
  }
  if (mode) return yield* Effect.fail(new Error("Unknown mode " + mode));
  return yield* attempt(() => evaluate(parseProject(input)));
});

Effect.runSync(run.pipe(Effect.match({
  onSuccess: result => console.log(JSON.stringify(result, null, 2)),
  onFailure: error => {
    console.error(error.message);
    process.exitCode = 1;
  },
})));
