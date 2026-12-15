import { closeSync, openSync, readSync } from "node:fs";
import { Schema } from "effect";
import { compileBench } from "./bench.js";
import { compileDrawing } from "./drawing.js";
import { keptImage } from "./digital.js";
import { capacity, fromBinary, isMemory, memoryImage, parseHex, setByte, toBinary } from "./memory.js";
import { draftText, readBoard, readDrawing, tooLarge, type ProjectFile } from "./portable.js";

// Called inside the CLI's Effect.try. Bound the read before allocating
// anything based on the selected file, including for malformed dumps.
function readImage(path: string) {
  const chunk = Buffer.alloc(8193);
  const fd = openSync(path, "r");
  try {
    let size = 0;
    while (size < chunk.length) {
      const count = readSync(fd, chunk, size, chunk.length - size, null);
      if (!count) return chunk.subarray(0, size);
      size += count;
    }
    throw new Error("Choose a memory image up to 8 KiB.");
  } finally { closeSync(fd); }
}

export function programMemory(input: unknown, [id, action, arg]: readonly string[]) {
  const board = input && typeof input === "object" &&
    ("kind" in input ? input.kind === "board" : "boards" in input);
  const file = board ? readBoard(input) : readDrawing(input);
  const items = file.kind === "board" ? file.data.parts : file.data.symbols;
  const part = items.find(item => item.part.id === id)?.part;
  if (part?.kind !== "ic" || !isMemory(part.chip)) throw new Error("Choose a RAM16 or EEPROM256 component by ID.");
  const kind = part.chip;
  const image = memoryImage(kind, part.image);
  if (arg === undefined) {
    if (action === "show") return { id, kind, bytes: capacity(kind), image };
    if (action === "export-bin") return Buffer.from(toBinary(kind, image));
    if (action === "export-hex") return Buffer.from(image.match(/.{32}/g)!.join("\n") + "\n");
    throw new Error("Expected show, export-bin, export-hex, set AA=DD, load-bin PATH, load-hex PATH or commit NS.");
  }
  function change(target: string, arg: string) {
    switch (action) {
      case "set": {
        const match = /^([0-9a-f]{1,2})=([0-9a-f]{1,2})$/i.exec(arg);
        if (!match) throw new Error("Use a hex address and byte, for example 0F=5A.");
        return setByte(kind, image, parseInt(match[1]!, 16), parseInt(match[2]!, 16));
      }
      case "load-hex": return parseHex(kind, new TextDecoder().decode(readImage(arg)));
      case "load-bin": return fromBinary(kind, readImage(arg));
      case "commit": {
        const until = Schema.decodeUnknownSync(Schema.NumberFromString)(arg);
        const circuit = file.kind === "board" ? compileBench(file.data).circuit : compileDrawing(file.data);
        return keptImage(circuit, until, target);
      }
      default: throw new Error("Unexpected memory operation or extra argument.");
    }
  }
  const next = { ...part, image: change(part.id, arg) };
  const replace = <T extends { part: unknown }>(item: T) => item.part === part ? { ...item, part: next } : item;
  const updated: ProjectFile = file.kind === "board"
    ? { ...file, data: { ...file.data, parts: file.data.parts.map(replace) } }
    : { ...file, data: { ...file.data, symbols: file.data.symbols.map(replace) } };
  if (!draftText(updated)) throw new Error(tooLarge);
  return updated;
}
