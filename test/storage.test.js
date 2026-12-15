import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { emptyLibrary } from "../dist/library.js";
import { blank } from "../dist/drawing.js";
import { drawingFile, importFile, maxBytes, parseFile, printFile, readDrawing } from "../dist/portable.js";
import { writeDraft, keys } from "../dist/storage.js";
import { defaults, restoreLesson } from "../dist/lesson.js";

test("First light can restore a backup over malformed storage without overwriting a newer draft", () => {
  const backup = JSON.stringify({ ...defaults, ohms: 220 });
  for (const corrupt of ["{", JSON.stringify({ ...defaults, ohms: -1 })]) {
    let value = corrupt;
    const storage = { getItem: () => value, setItem: (_, text) => { value = text; } };
    const initial = Effect.runSync(restoreLesson(storage));
    assert.deepEqual(initial, { project: null, stored: corrupt });
    assert.equal(value, corrupt);
    assert.equal(Effect.runSync(writeDraft(keys.lesson, backup, initial.stored, storage)), "saved");
    assert.deepEqual(Effect.runSync(restoreLesson(storage)), { project: JSON.parse(backup), stored: backup });
    assert.equal(Effect.runSync(writeDraft(keys.lesson, "stale", initial.stored, storage)), "conflict");
    assert.equal(value, backup);
  }
  assert.deepEqual(Effect.runSync(restoreLesson({ getItem: () => null })), { project: defaults, stored: null });
  assert.deepEqual(Effect.runSync(restoreLesson({ getItem() { throw Error(); } })), { project: null, stored: null });
});

test("an old tab cannot autosave over a newly generated copy", () => {
  const records = new Map([[keys.schematic, "manual"], [keys.board, "physical"]]);
  const storage = { getItem: k => records.get(k) ?? null, setItem: (k, text) => records.set(k, text) };
  const save = (text, before) => Effect.runSync(writeDraft(keys.copy, text, before, storage));
  assert.equal(save("original", null), "saved");
  assert.equal(save("edited", "original"), "saved");
  assert.equal(save("replacement", "edited"), "saved");
  assert.equal(save("stale edit", "edited"), "conflict");
  assert.equal(records.get(keys.copy), "replacement");
  assert.equal(records.get(keys.schematic), "manual");
  assert.equal(records.get(keys.board), "physical");
});

test("blocked storage reads and writes return a visible failure state", () => {
  const fail = () => { throw new Error("blocked"); };
  for (const getItem of [fail, () => null]) {
    const store = { getItem, setItem: fail };
    assert.equal(Effect.runSync(writeDraft(keys.schematic, "new", null, store)), "blocked");
  }
});

test("failed imports and a conflicting library replacement preserve the last good files", () => {
  const xor = readFileSync(new URL("../examples/xor.breaded.json", import.meta.url), "utf8");
  const records = new Map();
  const store = { getItem: k => records.get(k) ?? null, setItem: (k, text) => records.set(k, text) };
  const load = (slot, text, before = null) => Effect.runSync(importFile(slot, text, before, store));
  const schematic = printFile(drawingFile(blank(), ["XOR"]));
  assert.throws(() => load("schematic", schematic), /XOR/);
  const library = load("library", xor);
  const good = load("schematic", schematic);
  const before = new Map(records);
  assert.throws(() => load("library", printFile(emptyLibrary()), library.stored), /XOR/);
  assert.throws(() => load("schematic", "}", good.stored));
  assert.throws(() => load("schematic", xor, good.stored));
  assert.throws(() => load("schematic", schematic, "stale"));
  assert.throws(() => Effect.runSync(importFile("schematic", schematic, good.stored, {
    ...store, setItem() { throw new Error("quota"); },
  })));
  assert.deepEqual(records, before);
});

test("a malformed library does not block restoring a dependency-free project", () => {
  const records = new Map([[keys.library, "{"], [keys.schematic, "broken"]]);
  const storage = { getItem: k => records.get(k) ?? null, setItem: (k, text) => records.set(k, text) };
  const file = drawingFile(blank());
  Effect.runSync(importFile("schematic", printFile(file), "broken", storage));
  assert.deepEqual(readDrawing(JSON.parse(records.get(keys.schematic))), file);
  assert.deepEqual(readDrawing(blank()), file);
  assert.equal(records.get(keys.library), "{");
});

test("large truth tables still round-trip when indentation would exceed the import limit", () => {
  const pins = Array.from({ length: 16 }, (_, i) => ({
    name: "P" + i, number: i + 1, role: i === 15 ? "output" : "input",
  }));
  const rows = Array.from({ length: 32768 }, (_, i) => ({ inputs: i.toString(2).padStart(15, "0"), outputs: "0" }));
  const file = { ...emptyLibrary(), chips: [{ id: "T", name: "Large", pins, model: { kind: "table", rows } }] };
  assert.ok(JSON.stringify(file, null, 2).length > maxBytes);
  const text = printFile(file);
  assert.ok(text.length <= maxBytes);
  assert.equal(parseFile(text, emptyLibrary()).chips[0].model.rows.length, rows.length);
});

test("a small file with an impractical number of SVG bends cannot replace a working draft", () => {
  const drawing = { ...blank(), junctions: ["J1", "J2"].map((id, x) => ({ id, at: { x, y: 0 } })),
    wires: [{ id: "W", from: "J1", to: "J2", bends: Array(135000).fill({ x: 0, y: 0 }) }] };
  const text = JSON.stringify(drawingFile(drawing));
  assert.ok(text.length < maxBytes);
  let saved = "previous";
  const storage = { getItem: () => saved, setItem: (_, value) => { saved = value; } };
  assert.throws(() => Effect.runSync(importFile("schematic", text, saved, storage)), /too large/);
  assert.equal(saved, "previous");
});
