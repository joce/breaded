import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { traceBoard } from "./board.js";
import { edit, emptyCircuit, inspect } from "./circuit.js";
import { defaults, evaluate, parseProject } from "./lesson.js";

const attempt = <A>(task: () => A) => Effect.try({
  try: task,
  catch: cause => cause instanceof Error ? cause : new Error(String(cause)),
});

const run = Effect.gen(function* () {
  const args = process.argv.slice(2);
  const mode = args[0] === "--commands" || args[0] === "--trace" ? args.shift() : undefined;
  if (args.length > 1 || (mode && !args.length)) {
    return yield* Effect.fail(new Error("Expected one JSON argument or - for stdin."));
  }
  const input = args[0] === "-" ? yield* attempt(() => readFileSync(0, "utf8")) : args[0];
  if (input === undefined) return evaluate(defaults);
  if (mode === "--trace") return yield* attempt(() => traceBoard(JSON.parse(input)));
  if (mode === "--commands") {
    const commands: unknown = yield* attempt(() => JSON.parse(input));
    const circuit = yield* edit(emptyCircuit(), commands);
    return { circuit, ...inspect(circuit) };
  }
  return yield* attempt(() => evaluate(parseProject(input)));
});

Effect.runSync(run.pipe(Effect.match({
  onSuccess: result => console.log(JSON.stringify(result, null, 2)),
  onFailure: error => {
    console.error(error.message);
    process.exitCode = 1;
  },
})));
