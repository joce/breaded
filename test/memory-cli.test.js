import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { programMemory } from "../dist/memory-cli.js";
import { readBoard } from "../dist/portable.js";
import { compileBench } from "../dist/bench.js";
import { fromBoard } from "../dist/convert.js";
import { logicTrace } from "../dist/digital.js";
import { capture } from "../dist/bus.js";
import { advanceClock } from "../dist/clock.js";

const example = () => JSON.parse(readFileSync("examples/memory-board.breaded.json", "utf8"));
const run = (file, ...args) => {
  const result = spawnSync(process.execPath, ["dist/cli.js", "--memory", ...args, "-"],
    { input: JSON.stringify(file), maxBuffer: 3 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr.toString());
  return result.stdout;
};

test("the shared bus is driven only by ROM and RAM retains the byte at 100 ns unless protected", () => {
  const project = example();
  const { circuit } = compileBench(readBoard(project).data);
  const data = capture(circuit, logicTrace(circuit, 200), "RAM.11", "rising");
  assert.deepEqual(data.diagnostics, []);
  assert.deepEqual(data.trigger.times, [100, 200]);
  const word = data.frames.find(f => f.time === 20).words;
  assert.equal(word["ROM.Address"].hex, "0xA5");
  assert.equal(word["RAM.Address"].hex, "0xF");
  assert.equal(word["ROM.Data"].drive, "01011010");
  assert.deepEqual(word["RAM.Data"], { binary: "01011010", hex: "0x5A", drive: "ZZZZZZZZ" });
  const written = time => programMemory(project, ["RAM", "commit", time]).data.parts.find(i => i.part.id === "RAM").part.image;
  assert.equal(written("99"), "00".repeat(16));
  assert.equal(written("100"), "00".repeat(15) + "5A");
  const protect = project.data.parts.find(i => i.part.id === "Protect");
  protect.part.closed = true;
  assert.equal(written("200"), "00".repeat(16));
  protect.part.closed = false;
  project.data.jumpers.pop();
  assert.throws(() => written("200"), /unknown/);
});

test("a write at the exact turn-on edge cannot sample an unloaded pull through a resistor", () => {
  const { circuit } = compileBench(example().data);
  circuit.parts.find(p => p.id === "Write").pulse.period = 20e-9;
  circuit.parts.push({ id: "Series", kind: "resistor", ohms: 330 }, { id: "Pull", kind: "resistor", ohms: 10000 });
  Object.assign(circuit.connections, {
    "Series.a": circuit.connections["ROM.19"], "Series.b": "tap", "RAM.19": "tap",
    "Pull.a": "tap", "Pull.b": circuit.connections["V1.b"],
  });
  assert.throws(() => logicTrace(circuit, 20), /through a load/);
});

test("a memory held off the timepiece bus allows clock acceleration", () => {
  const { circuit } = compileBench(JSON.parse(readFileSync("examples/clock-board.breaded.json", "utf8")).data);
  const pins = circuit.connections;
  circuit.parts.push({ id: "U", kind: "ic", chip: "RAM16" });
  for (const pin of [1, 2, 3, 4, 12]) pins["U." + pin] = pins["V1.b"];
  for (const pin of [9, 10, 11, 21, 24]) pins["U." + pin] = pins["V1.a"];
  pins["U.13"] = pins["Seconds.9"];
  assert.equal(advanceClock(circuit, 1).time, "23:59:56");
  pins["U.9"] = pins["U.10"] = pins["V1.b"];
  assert.throws(() => advanceClock(circuit, 1), /drive/);
});

test("an unpowered chip cannot inherit a snapshot from a property of Object", () => {
  const file = example();
  const ram = file.data.parts.find(i => i.part.id === "RAM").part;
  ram.id = "constructor";
  ram.image = "AA".repeat(16);
  file.data.jumpers = file.data.jumpers.filter(w => w.id !== "W5");
  assert.throws(() => programMemory(file, [ram.id, "commit", "100"]), /power and ground/);
  assert.equal(ram.image, "AA".repeat(16));
});

test("a large programmable board still fits in the offline import limit after editing", () => {
  const file = example();
  file.data.jumpers[0].bends = Array.from({ length: 23000 }, () => ({ x: 1.111111111111111, y: 0.888888888888888 }));
  const output = run(file, "RAM", "set", "01=FF");
  assert.ok(output.length <= 2 * 1024 * 1024);
  assert.equal(readBoard(JSON.parse(output)).data.jumpers[0].bends.length, 23000);
});

test("the CLI reopens board and schematic images and exports exact bytes without a JSON wrapper", t => {
  const dir = mkdtempSync(join(tmpdir(), "breaded-bytes-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const project = example();
  project.requires = ["Saved"];
  const changed = JSON.parse(run(project, "ROM", "set", "A5=80"));
  assert.deepEqual(changed.requires, ["Saved"]);
  const saved = JSON.parse(run(changed, "RAM", "commit", "100"));
  assert.deepEqual(saved.requires, ["Saved"]);
  const drawing = { ...saved, kind: "schematic", data: fromBoard(saved.data) };
  const binary = run(drawing, "RAM", "export-bin");
  assert.deepEqual(binary, Buffer.from("00".repeat(15) + "80", "hex"));
  const path = join(dir, "ram.bin");
  writeFileSync(path, binary);
  const restored = JSON.parse(run(project, "RAM", "load-bin", path));
  const hex = run(restored, "RAM", "export-hex");
  assert.equal(hex.toString(), binary.toString("hex") + "\n");
  writeFileSync(path, "aF " + "00 ".repeat(14) + "FE\n");
  const loaded = programMemory(drawing, ["RAM", "load-hex", path]);
  assert.deepEqual(loaded.requires, ["Saved"]);
  assert.equal(loaded.kind, "schematic");
  assert.deepEqual(programMemory(loaded, ["RAM", "show"]),
    { id: "RAM", kind: "RAM16", bytes: 16, image: "AF" + "00".repeat(14) + "FE" });
  assert.throws(() => programMemory(project, ["RAM", "load-bin", path]));
  assert.throws(() => programMemory(project, ["RAM", "set", "10=FF"]));
  assert.throws(() => programMemory(project, ["V1", "show"]));
  assert.throws(() => programMemory(project, ["RAM", "commit", "-1"]));
  writeFileSync(path, " ".repeat(8193));
  assert.throws(() => programMemory(project, ["ROM", "load-hex", path]), /8 KiB/);
});
