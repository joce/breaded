import { readFileSync } from "node:fs";
import { Effect, Schema } from "effect";
import { Id } from "./identity.js";
import { traceBoard } from "./board.js";
import { analyzeBench } from "./bench.js";
import { boardFile, draftText, drawingFile, printFile, readBoard, readDrawing } from "./portable.js";
import { stepClock } from "./timepiece.js";
import { edit, emptyCircuit, inspect } from "./circuit.js";
import { compileDrawing, nets } from "./drawing.js";
import { wireReadings } from "./wire-readings.js";
import { defaults, evaluate, parseProject } from "./lesson.js";
import { measure, referenceSupply } from "./measure.js";
import { probe } from "./probe.js";
import { advice } from "./advice.js";
import { simulate } from "./transient.js";
import { frequencyResponse } from "./ac.js";
import { logicTrace } from "./digital.js";
import { capture, Edge } from "./bus.js";
import { programMemory } from "./memory-cli.js";
import { computerTrace } from "./computer.js";
import { checkLibrary } from "./library.js";
import { checkPlaceable } from "./combinational.js";
import { compareChips } from "./compare.js";

const attempt = <A>(task: () => A) => Effect.try({
  try: task,
  catch: cause => cause instanceof Error ? cause : new Error(String(cause)),
});

const Step = Schema.Struct({
  target: Id, count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
  contact: Schema.Literals(["clean", "bounce", "debounce"]),
});
const Ticks = Schema.NumberFromString.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: 1e9 }));

const run = Effect.gen(function* () {
  const args = process.argv.slice(2);
  const mode = args[0]?.startsWith("--") ? args.shift() : undefined;
  const probes = args.splice(0, mode === "--ac" ? 4 : mode === "--measure" || mode === "--step" || mode === "--capture" ? 3 :
    mode === "--memory" ? Math.min(3, args.length - 1) :
    mode === "--clock" ? (args.length === 3 ? 2 : 1) :
    mode === "--scope" || mode === "--compare" ? 2 :
    mode === "--logic" || mode === "--computer" || mode === "--probe" ? 1 : 0);
  if (args.length > 1 || (mode && !args.length)) {
    return yield* Effect.fail(new Error("Expected one JSON argument or - for stdin."));
  }
  const input = args[0] === "-" ? yield* attempt(() => readFileSync(0, "utf8")) : args[0];
  if (input === undefined) return evaluate(defaults);
  if (mode === "--models") return yield* attempt(() => {
    const library = checkLibrary(JSON.parse(input));
    return library.chips.map(chip => {
      checkPlaceable(chip);
      const { id, model, pins } = chip;
      return { id, kind: model.kind, version: "version" in model ? model.version : 1,
        pins: pins.toSorted((a, b) => a.number - b.number),
        ...(model.kind === "machine" && { initial: model.initial, clock: model.clock, reset: model.reset }),
        ...(model.kind === "network" && { branches: model.branches.map(b => b.id) }),
        ...(model.kind === "local" && { key: model.key, revision: model.revision }) };
    });
  });
  if (mode === "--memory") return yield* attempt(() => {
    const result = programMemory(JSON.parse(input), probes);
    return "data" in result ? Buffer.from(printFile(result)) : result;
  });
  if (mode === "--clock") return yield* attempt(() => {
    const ticks = Schema.decodeUnknownSync(Ticks)(probes[0]);
    const { data, requires } = readBoard(JSON.parse(input));
    const { bench, ...clock } = stepClock(data, ticks, probes[1]);
    const { report } = analyzeBench(bench);
    return { ...clock, displays: report.logic?.displays ?? {}, diagnostics: report.diagnostics, board: boardFile(bench, requires) };
  });
  if (mode === "--compare") return yield* attempt(() =>
    compareChips(checkLibrary(JSON.parse(input)), probes[0]!, probes[1]!));
  if (mode === "--measure" || mode === "--ac" || mode === "--scope" || mode === "--logic" || mode === "--step" ||
      mode === "--capture" || mode === "--computer" || mode === "--probe") return yield* attempt(() => {
    const value = JSON.parse(input);
    function schematic() {
      const drawing = readDrawing(value).data;
      const circuit = compileDrawing(drawing);
      return { circuit, report: inspect(circuit), holes: nets(drawing) };
    }
    const { circuit, report, holes } = value?.kind === "board" || (value?.kind === undefined && Array.isArray(value?.boards))
      ? analyzeBench(readBoard(value).data) : schematic();
    if (mode === "--ac") {
      const number = Schema.decodeUnknownSync(Schema.NumberFromString);
      return frequencyResponse(circuit, probes[0]!, number(probes[1]), number(probes[2]), number(probes[3]));
    }
    if (mode === "--probe") return probe(circuit, report, probes[0]!, holes);
    if (mode === "--logic") return logicTrace(circuit, Number(probes[0]));
    if (mode === "--computer") return computerTrace(circuit, Schema.decodeUnknownSync(Ticks)(probes[0]));
    if (mode === "--capture") {
      const edge = Schema.decodeUnknownSync(Edge)(probes[2]);
      const until = Schema.decodeUnknownSync(Schema.NumberFromString)(probes[0]);
      return capture(circuit, logicTrace(circuit, until), probes[1]!, edge);
    }
    if (mode === "--step") {
      const { target, count, contact } = Schema.decodeUnknownSync(Step)({
        target: probes[0], count: Number(probes[1]), contact: probes[2],
      });
      return logicTrace(circuit, count * 20_000_000, {
        target, presses: Array.from({ length: count }, (_, i) => 1_000_000 + i * 20_000_000),
        bounce: contact !== "clean", debounce: contact === "debounce",
      });
    }
    if (mode === "--scope") {
      const dt = Number(probes[0]), steps = Number(probes[1]);
      return { dt, samples: simulate(circuit, dt, steps) };
    }
    const meter = measure(circuit, report, probes[0]!, probes[1]!, probes[2]!, holes);
    return { circuit, report, meter, advice: advice(circuit, report) };
  });
  if (mode === "--trace") return yield* attempt(() => traceBoard(JSON.parse(input)));
  if (mode === "--bench") return yield* attempt(() => analyzeBench(readBoard(JSON.parse(input)).data));
  if (mode === "--convert") {
    const value = yield* attempt(() => JSON.parse(input));
    const { data, requires } = yield* attempt(() => readBoard(value));
    const { autoPlace } = yield* Effect.promise(() => import("./layout.js"));
    const drawing = yield* autoPlace(data);
    if (value.kind !== "board") return drawing;
    const file = drawingFile(drawing, requires);
    if (!draftText(file)) return yield* Effect.fail(new Error("The schematic exceeds 2 MiB or 24,000 elements. Simplify the board first."));
    return Buffer.from(printFile(file));
  }
  if (mode === "--wires" || mode === "--schematic") return yield* attempt(() => {
    const drawing = readDrawing(JSON.parse(input)).data;
    const circuit = compileDrawing(drawing);
    const report = inspect(circuit);
    const names = nets(drawing);
    if (mode === "--schematic") return { circuit, nets: names, ...report };
    const source = referenceSupply(circuit, report);
    return { reference: source ? source.id + ".b" : null, wires: wireReadings(drawing, report, names),
      diagnostics: report.diagnostics };
  });
  if (mode === "--commands") {
    const commands: unknown = yield* attempt(() => JSON.parse(input));
    const circuit = yield* edit(emptyCircuit(), commands);
    return { circuit, ...inspect(circuit) };
  }
  if (mode) return yield* Effect.fail(new Error("Unknown mode " + mode));
  return yield* attempt(() => evaluate(parseProject(input)));
});

await Effect.runPromise(run.pipe(Effect.match({
  onSuccess: result => Buffer.isBuffer(result) ? process.stdout.write(result) : console.log(JSON.stringify(result, null, 2)),
  onFailure: error => {
    console.error(error.message);
    process.exitCode = 1;
  },
})));
