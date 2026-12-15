import { Effect, Schema } from "effect";
import { Bench, checkBench } from "./bench.js";
import { Drawing, checkDrawing } from "./drawing.js";
import { Id } from "./identity.js";
import { type Library, checkLibrary, checkRequirements, emptyLibrary } from "./library.js";
import { browserStorage, keys, writeDraft } from "./storage.js";
import { packagePins } from "./packages.js";

const base = { version: Schema.Literal(1), requires: Schema.Array(Id) };
export const BoardFile = Schema.Struct({ ...base, kind: Schema.Literal("board"), data: Bench });
export const DrawingFile = Schema.Struct({ ...base, kind: Schema.Literal("schematic"), data: Drawing });
export const ProjectFile = Schema.Union([BoardFile, DrawingFile]);
export type ProjectFile = typeof ProjectFile.Type;
export type Portable = ProjectFile | Library;
export const maxBytes = 2 * 1024 * 1024;
export const boardFile = (data: Bench, requires: readonly string[] = []): typeof BoardFile.Type =>
  ({ kind: "board", version: 1, requires, data });
export const drawingFile = (data: Drawing, requires: readonly string[] = []): typeof DrawingFile.Type =>
  ({ kind: "schematic", version: 1, requires, data });

export function printFile(file: Portable) {
  const pretty = JSON.stringify(file, null, 2);
  return new TextEncoder().encode(pretty).length <= maxBytes ? pretty : JSON.stringify(file);
}

function renderSize(file: ProjectFile) {
  // Prevent a small JSON file from expanding into an unrenderable SVG or
  // exceeding the host's argument limit when rendering a large polyline.
  const length = (entries: readonly { bends: readonly unknown[] }[]) =>
    entries.reduce((sum, e) => sum + 1 + e.bends.length, 0);
  return file.kind === "board"
    ? file.data.boards.length * 400 + file.data.parts.length + length(file.data.jumpers)
    : file.data.symbols.reduce((sum, { part }) => sum + (part.kind === "ic" ? packagePins(part).length : 1), 0)
      + file.data.junctions.length + length(file.data.wires);
}

/** Refuse a draft that could be saved locally but not restored from its backup. */
export function draftText(file: ProjectFile) {
  if (renderSize(file) > 24000) return undefined;
  const text = JSON.stringify(file);
  return new TextEncoder().encode(text).length <= maxBytes ? text : undefined;
}

export const tooLarge = "This change would exceed the backup limit of 2 MiB or 24,000 drawing elements. The previous draft is intact.";

function decodeProject(input: unknown) {
  const file = Schema.decodeUnknownSync(ProjectFile)(input, { onExcessProperty: "error" });
  if (new Set(file.requires).size !== file.requires.length) throw new Error("Duplicate chip ID in requirements.");
  if (renderSize(file) > 24000) throw new Error("Project too large to draw. Reduce the board count or wire bends.");
  if (file.kind === "board") checkBench(file.data);
  else checkDrawing(file.data);
  return file;
}

export function parseFile(text: string, library: Library | (() => Library)): Portable {
  if (new TextEncoder().encode(text).length > maxBytes) throw new Error("Choose a file up to 2 MiB.");
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { throw new Error("Invalid JSON. Check for missing quotes, commas or brackets."); }
  if (!value || typeof value !== "object" || !("version" in value) || value.version !== 1) {
    throw new Error("Unsupported file version. Choose a version 1 Breaded file.");
  }
  if ("kind" in value && value.kind === "library") return checkLibrary(value);
  const project = decodeProject(value);
  if (project.requires.length) checkRequirements(project.requires, typeof library === "function" ? library() : library);
  return project;
}

// Older local drafts and headless commands use bare drawings and workbenches.
// Only import through Files requires the explicit versioned envelope.
export function readBoard(input: unknown) {
  if (input && typeof input === "object" && "kind" in input) {
    const project = decodeProject(input);
    if (project.kind !== "board") throw new Error("Expected a breadboard.");
    return project;
  }
  return boardFile(checkBench(input));
}

export function readDrawing(input: unknown) {
  if (input && typeof input === "object" && "kind" in input) {
    const project = decodeProject(input);
    if (project.kind !== "schematic") throw new Error("Expected a schematic.");
    return project;
  }
  return drawingFile(checkDrawing(input));
}

export function readLibrary(storage = browserStorage) {
  const stored = storage.getItem(keys.library);
  return { stored, library: stored === null ? emptyLibrary() : checkLibrary(JSON.parse(stored)) };
}

export function verifyDependencies(requires: readonly string[], storage = browserStorage) {
  if (requires.length) checkRequirements(requires, readLibrary(storage).library);
}

export type Slot = "board" | "schematic" | "copy" | "library";

/** Validate the entire candidate before a single write. A library change
 * must not orphan a project, even one that is closed at the moment. */
export function importFile(slot: Slot, text: string, expected: string | null, storage = browserStorage) {
  return Effect.gen(function* () {
    const file = yield* Effect.try({
      try: () => {
        const candidate = parseFile(text, () => readLibrary(storage).library);
        const kind = slot === "copy" ? "schematic" : slot;
        if (candidate.kind !== kind) throw new Error("Choose a " + kind + " file for this view.");
        if (candidate.kind === "library") {
          for (const name of ["board", "schematic", "copy"] as const) {
            const saved = storage.getItem(keys[name]);
            if (saved === null) continue;
            let project: ProjectFile;
            try { project = name === "board" ? readBoard(JSON.parse(saved)) : readDrawing(JSON.parse(saved)); }
            catch { continue; } // An unreadable draft must not prevent recovery of its library.
            checkRequirements(project.requires, candidate);
          }
        }
        return candidate;
      },
      catch: cause => cause instanceof Error ? cause : new Error("Could not read the file or local library."),
    });
    const stored = JSON.stringify(file);
    const result = yield* writeDraft(keys[slot], stored, expected, storage);
    if (result !== "saved") return yield* Effect.fail(new Error(result === "conflict"
      ? "Another tab changed this draft. Reload before importing." : "Storage unavailable. The previous draft is unchanged."));
    return { file, stored };
  });
}
