import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { writeDraft, keys } from "../dist/storage.js";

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
