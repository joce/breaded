import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { compileBench } from "../dist/bench.js";
import { computerTrace } from "../dist/computer.js";
import { fromBoard } from "../dist/convert.js";
import { logicTrace } from "../dist/digital.js";
import { compileDrawing } from "../dist/drawing.js";
import { emptyLibrary } from "../dist/library.js";
import { parseFile, printFile, readBoard } from "../dist/portable.js";

const input = readFileSync("examples/computer-board.breaded.json", "utf8");
const board = readBoard(JSON.parse(input));
const { circuit } = compileBench(board.data);
const before = "0E0E000E" + "00".repeat(12);
const after = "0E0E1C0E" + "00".repeat(12);

// Each row is sampled 200 ns after an edge. The instruction is the next one
// to run. STA changes RAM on step 3, and OUT holds 1C through the second ADD.
// These values are worked out by hand, independent of the control ROM.
const expected = [
  // step, time, PC, next,  A,    B,    OUT,  RAM,    LEDs, stop
  [0,  200, 0, 0x10, 0x00, 0x00, 0x00, before, "00", false],
  [1, 1200, 1, 0x21, 0x0e, 0x0e, 0x00, before, "00", false],
  [2, 2200, 2, 0x32, 0x1c, 0x0e, 0x00, before, "00", false],
  [3, 3200, 3, 0x40, 0x1c, 0x0e, 0x00, after,  "00", false],
  [4, 4200, 4, 0x12, 0x1c, 0x0e, 0x1c, after,  "1C", false],
  [5, 5200, 5, 0x23, 0x1c, 0x1c, 0x1c, after,  "1C", false],
  [6, 6200, 6, 0x40, 0x2a, 0x0e, 0x1c, after,  "1C", false],
  [7, 7200, 7, 0xf0, 0x2a, 0x0e, 0x2a, after,  "2A", true],
];
const rows = trace => trace.steps.map(({ step, time, pc, instruction, a, b, out, ram, display, halted }) =>
  [step, time, pc, instruction, a, b, out, ram, display, halted]);

function reload(program, ram) {
  const file = structuredClone(board);
  file.data.parts.find(i => i.part.id === "Program").part.image = program.padEnd(512, "F");
  file.data.parts.find(i => i.part.id === "RAM").part.image = ram;
  return parseFile(printFile(file), emptyLibrary()).data;
}

test("the wired computer and its schematic copy reproduce the register, RAM and output sequence", () => {
  assert.deepEqual(rows(computerTrace(circuit, 16)), expected);
  assert.deepEqual(rows(computerTrace(compileDrawing(fromBoard(board.data)), 16)), expected);
  // Restarting and stopping on either side of the write must not inherit a prior run's RAM.
  for (const n of [0, 2, 3, 7]) assert.deepEqual(rows(computerTrace(circuit, n)), expected.slice(0, n + 1));
  for (const n of [-1, 0.5, 17, NaN]) assert.throws(() => computerTrace(circuit, n));
});

test("the computer CLI stops at HALT and agrees with the hand-computed timeline", () => {
  const result = JSON.parse(execFileSync(process.execPath, ["dist/cli.js", "--computer", "16", "-"], { input }));
  assert.deepEqual(rows(result), expected);
});

test("the operand, accumulator, write pulse and output follow real edges in the circuit", () => {
  const trace = logicTrace(circuit, 7200);
  assert.deepEqual(trace.diagnostics, []);
  const at = ns => trace.frames.findLast(f => f.time <= ns).pins;
  // The NAND inverter takes 9 ns to rise. The receiving 173 follows 18 ns later.
  assert.equal(at(526)["BL.4"], "0");
  assert.equal(at(527)["BL.4"], "1");
  assert.equal(at(1017)["AL.4"], "0");
  assert.equal(at(1018)["AL.4"], "1");
  assert.equal(at(2018)["AH.3"], "1");
  assert.equal(at(2500)["RAM.11"], "1");
  assert.equal(at(2550)["RAM.11"], "0");
  assert.equal(at(3000)["RAM.11"], "0");
  assert.equal(at(3050)["RAM.11"], "1");
  assert.equal(at(4017)["OutH.3"], "0");
  assert.equal(at(4018)["OutH.3"], "1");
  assert.equal(trace.memories.RAM.image, after);
});

test("grounding the ALU carry changes the store and both OUTs", () => {
  const pins = circuit.connections;
  assert.equal(pins["AddH.7"], pins["AddL.9"]);
  const grounded = { ...circuit, connections: { ...pins, "AddH.7": pins["V1.b"] } };
  const { steps } = computerTrace(grounded, 7);
  assert.equal(steps[3].ram, "0E0E0C0E" + "00".repeat(12));
  assert.equal(steps[4].display, "0C");
  assert.equal(steps[7].display, "0A");
});

test("removing the Carry jumper leaves the high nibble unknown and blocks the RAM write", () => {
  const jumpers = board.data.jumpers.filter(w => w.id !== "Carry");
  assert.equal(jumpers.length, board.data.jumpers.length - 1);
  const broken = compileBench({ ...board.data, jumpers }).circuit;
  const trace = logicTrace(broken, 4200);
  assert.ok(trace.diagnostics.some(d => d.pin === "AddH.7" && d.code === "FloatingInput"));
  assert.equal(trace.memories.RAM.invalid, true);
  const { steps } = computerTrace(broken, 4);
  assert.equal(steps[2].a, -1);
  assert.equal(steps[3].ram, before);
  assert.equal(steps[4].out, -1);
  assert.equal(steps[4].display, "?C");
});

test("changing the microcode alone turns ADD into a load", () => {
  // Copy the LDA control word onto ADD without touching the program ROM.
  const bench = structuredClone(board.data);
  const control = bench.parts.find(i => i.part.id === "Control").part;
  control.image = control.image.slice(0, 4) + control.image.slice(2, 4) + control.image.slice(6);
  const rewritten = computerTrace(compileBench(bench).circuit, 7).steps;
  assert.equal(rewritten[1].instruction, 0x21);
  assert.equal(rewritten[2].a, 0x0e);
  assert.equal(rewritten[7].display, "0E");
});

test("a reprogrammed and reopened board wraps an overflowing sum, stores it and reads it back", () => {
  // F7 + C8 = 1BF. The byte in RAM[D] is BF. LDA 0 and NOP intervene
  // before LDA D, so a register that accidentally holds the sum cannot pass.
  const ram = "C3" + "00".repeat(13) + "C8F7";
  const changed = "C3" + "00".repeat(12) + "BFC8F7";
  const loaded = reload("1F2E3D10001D40F0", ram);
  const { steps } = computerTrace(compileBench(loaded).circuit, 16);
  assert.deepEqual(steps.map(s => s.a), [0, 0xf7, 0xbf, 0xbf, 0xc3, 0xc3, 0xbf, 0xbf]);
  assert.deepEqual(steps.map(s => s.ram), [ram, ram, ram, changed, changed, changed, changed, changed]);
  assert.equal(steps.at(-1).out, 0xbf);
  assert.equal(steps.at(-1).display, "BF");
  assert.equal(steps.at(-1).halted, true);
});

test("a halted machine makes no writes and a full page of NOPs wraps the four-bit PC", () => {
  const idle = compileBench(reload("F032", before)).circuit;
  const halted = computerTrace(idle, 16).steps;
  assert.equal(halted.length, 1);
  assert.equal(halted[0].halted, true);
  assert.equal(halted[0].ram, before);
  // Keep the HALT opcode but bypass its physical connection to the PC.
  const bypass = { ...idle, connections: { ...idle.connections, "PC.9": idle.connections["V1.b"] } };
  assert.deepEqual(computerTrace(bypass, 2).steps.map(s => s.pc), [0, 1, 2]);
  const nop = compileBench(reload("00".repeat(16), before)).circuit;
  const running = computerTrace(nop, 16).steps;
  assert.deepEqual(running.map(s => s.pc), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 0]);
  assert.ok(running.every(s => !s.halted && s.ram === before));
});

test("opening both middle segments turns 88 into 00 on the panel while OUT still reads 88", () => {
  const bench = reload("1040F0", "88" + "00".repeat(15));
  const { circuit: intact } = compileBench(bench);
  assert.equal(computerTrace(intact, 2).steps.at(-1).display, "88");
  const displays = intact.parts.filter(p => p.chip === "SEG7-CC");
  assert.equal(displays.length, 2);
  const middle = displays.map(p => intact.connections[p.id + ".10"]);
  const kept = bench.parts.filter(({ part }) => part.kind !== "resistor" ||
    !["a", "b"].some(end => middle.includes(intact.connections[part.id + "." + end])));
  assert.equal(bench.parts.length - kept.length, 2);
  const open = compileBench({ ...bench, parts: kept }).circuit;
  const physical = logicTrace(open, 2200).frames.at(-1);
  for (const { id } of displays) assert.equal(physical.displays[id].lit, "abcdef");
  const snapshot = computerTrace(open, 2).steps.at(-1);
  assert.equal(snapshot.out, 0x88);
  assert.equal(snapshot.display, "00");
});
