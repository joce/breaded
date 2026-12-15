import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

test("the compiled entry point runs", () => {
  const output = execFileSync(process.execPath, ["dist/index.js"], {
    encoding: "utf8",
  });
  assert.equal(output.trim(), "Hello from breaded!");
});
