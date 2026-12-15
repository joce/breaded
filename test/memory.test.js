import assert from "node:assert/strict";
import test from "node:test";
import { Effect } from "effect";
import { mountDip } from "../dist/bench.js";
import { edit, emptyCircuit } from "../dist/circuit.js";
import { fromBoard } from "../dist/convert.js";
import { logicTrace } from "../dist/digital.js";
import { emptyLibrary } from "../dist/library.js";
import { simulateLogic } from "../dist/logic.js";
import { capacity, fromBinary, memoryGates, memoryImage, parseHex, setByte, toBinary } from "../dist/memory.js";
import { packagePins } from "../dist/packages.js";
import { boardFile, drawingFile, parseFile, printFile } from "../dist/portable.js";

const models = [["RAM16", 16, "00"], ["EEPROM256", 256, "FF"]];
const hex = n => n.toString(16).padStart(2, "0").toUpperCase();
const part = (chip, image) => ({ kind: "ic", id: "U", chip, image });
const apply = (circuit, _tag, device) => Effect.runSync(edit(circuit, [{ _tag, part: device }]));

test("binary, compact hex and a byte-oriented hex dump preserve every byte in address order", () => {
  for (const [chip, size, erased] of models) {
    assert.equal(capacity(chip), size);
    assert.equal(memoryImage(chip), erased.repeat(size));
    const bytes = Uint8Array.from({ length: size }, (_, i) => (i * 73 + 11) % 256);
    const image = Array.from(bytes, hex).join("");
    assert.equal(fromBinary(chip, bytes), image);
    assert.equal(memoryImage(chip, image.toLowerCase()), image);
    assert.equal(parseHex(chip, image), image);
    assert.equal(parseHex(chip, "  " + Array.from(bytes, hex).join(" \r\n\t").toLowerCase()), image);
    assert.deepEqual(toBinary(chip, image), bytes);
    const modified = setByte(chip, setByte(chip, image, 0, 0), size - 1, 255);
    assert.equal(modified, "00" + image.slice(2, -2) + "FF");
  }
});

test("invalid image lengths, partial bytes, out-of-range addresses and non-bytes cannot be truncated or wrapped", () => {
  for (const [chip, size] of models) {
    const image = "AB".repeat(size);
    for (const length of [0, size - 1, size + 1]) {
      assert.throws(() => fromBinary(chip, new Uint8Array(length)));
      assert.throws(() => parseHex(chip, "ab".repeat(length)));
    }
    for (const prefix of ["A", "A B", "F!", "0xFF", "-1", "5.0"]) {
      assert.throws(() => parseHex(chip, prefix + image.slice(2)));
    }
    for (const value of [-1, 0.5, size, NaN, Infinity]) assert.throws(() => setByte(chip, image, value, 42));
    for (const value of [-1, 0.5, 256, NaN, Infinity]) assert.throws(() => setByte(chip, image, 0, value));
  }
});

test("only memory accepts an image and Configure cannot swap the chip or install a malformed image", () => {
  assert.throws(() => apply(emptyCircuit(), "Place", part("74LS245", "00".repeat(16))));
  for (const [chip, size, erased] of models) {
    const image = erased.repeat(size);
    const placed = apply(emptyCircuit(), "Place", part(chip, image));
    const other = chip === "RAM16" ? "EEPROM256" : "RAM16";
    assert.throws(() => apply(placed, "Configure", part(other, memoryImage(other))));
    for (const bad of [image.slice(2), image + "00", "1G" + image.slice(2), image + "\n", " " + image]) {
      assert.throws(() => apply(placed, "Configure", part(chip, bad)));
    }
    const programmed = part(chip, "A5" + image.slice(2));
    assert.deepEqual(apply(placed, "Configure", programmed).parts, [programmed]);
    assert.equal(placed.parts[0].image, image);
  }
});

// Physical pins in increasing order of bit significance on the teaching DIP.
const address = size => size === 16 ? [1, 2, 3, 4] : [1, 2, 3, 4, 5, 6, 7, 8];
const data = [20, 19, 18, 17, 16, 15, 14, 13];
const drive = (time, n, value) => ({ time, pin: "P." + n, net: "U." + n, value: String(value) });
const word = (time, pins, value) => pins.map((n, i) =>
  drive(time, n, typeof value === "number" ? (value >> i) & 1 : value));
const output = (trace, time) => {
  const { drivers } = trace.frames.findLast(f => f.time <= time);
  return data.toReversed().map(n => drivers["U." + n]).join("");
};
const read = [drive(0, 9, 0), drive(0, 10, 0), drive(0, 11, 1), drive(0, 21, 1)];
const gates = (chip, image) => memoryGates("U", chip, pin => pin, image);

test("a protected memory reads every address after 20 ns, including its first and last byte", () => {
  for (const [chip, size] of models) {
    const values = Array.from({ length: size }, (_, i) => (i * 37 + 23) % 256);
    const drives = [...read, ...values.flatMap((_, i) => word(30 * i, address(size), i))];
    const trace = simulateLogic(gates(chip, values.map(hex).join("")), drives, 30 * size);
    assert.deepEqual(trace.warnings, []);
    let last = "ZZZZZZZZ";
    for (const [i, value] of values.entries()) {
      assert.equal(output(trace, 30 * i + 19), last, chip + " before address " + i);
      last = value.toString(2).padStart(8, "0");
      assert.equal(output(trace, 30 * i + 20), last, chip + " at address " + i);
    }
  }
});

test("an unknown address drives X during reads and each disable condition releases the bus after 20 ns", () => {
  for (const [chip, size] of models) {
    for (const [control, disabled] of [[9, 1], [10, 1], [11, 0]]) {
      const trace = simulateLogic(gates(chip), [
        ...read, ...word(0, address(size), 0), drive(30, 1, "Z"), drive(60, control, disabled),
      ], 80);
      assert.equal(output(trace, 50), "XXXXXXXX");
      assert.equal(output(trace, 79), "XXXXXXXX");
      assert.equal(output(trace, 80), "ZZZZZZZZ");
    }
  }
});

test("only the selected rising /WE edge writes, and repeating a trace starts from the original image", () => {
  for (const [chip, size, erased] of models) {
    const devices = gates(chip);
    const initial = erased.repeat(size);
    const drives = [
      drive(0, 9, 0), drive(0, 10, 1), drive(0, 11, 1), drive(0, 21, 0),
      ...word(0, address(size), 0), ...word(0, data, 0x33), drive(20, 11, 0),
      ...word(30, address(size), size - 1), ...word(30, data, 0x96), drive(40, 11, 1),
      ...word(45, data, 0x75), ...word(50, data, "Z"), drive(50, 10, 0),
    ];
    const trace = simulateLogic(devices, drives, 70);
    assert.deepEqual(trace.warnings, []);
    assert.equal(output(trace, 69), "ZZZZZZZZ");
    assert.equal(output(trace, 70), "10010110");
    assert.deepEqual(trace.memories.U, { image: initial.slice(2) + "96", invalid: false });
    assert.deepEqual(simulateLogic(devices, drives, 39).memories.U, { image: initial, invalid: false });
    for (const [pin, value] of [[9, 1], [10, 0], [21, 1]]) {
      const inhibited = simulateLogic(devices, [...drives, drive(35, pin, value)], 40);
      assert.deepEqual(inhibited.memories.U, { image: initial, invalid: false });
    }
  }
});

test("a floating or indeterminate data or address bit rejects the entire write", () => {
  for (const [chip, size, erased] of models) {
    for (const pin of [address(size).at(-1), data.at(-1)]) {
      for (const value of ["X", "Z"]) {
        const trace = simulateLogic(gates(chip), [
          drive(0, 9, 0), drive(0, 10, 1), drive(0, 11, 0), drive(0, 21, 0),
          ...word(0, address(size), 0), ...word(0, data, 0x55),
          drive(15, pin, value), drive(20, 11, 1), drive(30, pin, 0),
        ], 40);
        assert.deepEqual(trace.memories.U, { image: erased.repeat(size), invalid: true });
      }
    }
  }
});

test("a real pulse programs the final byte, which survives explicit save, reload and schematic conversion", () => {
  for (const [chip, size, erased] of models) {
    const memory = part(chip, erased.repeat(size));
    const pins = packagePins(memory);
    assert.equal(pins.length, 24);
    for (const n of [...(size === 16 ? [5, 6, 7, 8] : []), 22, 23]) assert.equal(pins[n - 1].role, "nc");
    for (const [i, n] of data.entries()) assert.deepEqual(pins[n - 1], { number: n, name: "D" + i, role: "io" });
    const parts = [memory, { kind: "source", id: "V", volts: 5 },
      { kind: "source", id: "P", volts: 5, pulse: { low: 0, period: 100e-9, duty: 0.5 } }];
    const connections = {
      "V.a": "high", "V.b": "low", "P.a": "pulse", "P.b": "low", "U.9": "low", "U.10": "high",
      "U.11": "pulse", "U.12": "low", "U.21": "low", "U.24": "high",
    };
    for (const n of address(size)) connections["U." + n] = "high";
    for (const [i, n] of data.entries()) connections["U." + n] = (0x5a >> i) & 1 ? "high" : "low";
    const circuit = { parts, connections, selection: null };
    const trace = logicTrace(circuit, 100);
    assert.deepEqual(trace.diagnostics, []);
    const programmed = part(chip, trace.memories.U.image);
    assert.equal(programmed.image, erased.repeat(size - 1) + "5A");
    assert.equal(logicTrace(circuit, 99).memories.U.image, erased.repeat(size));

    const board = boardFile({
      boards: [{ id: "B", at: { x: 0, y: 0 }, turn: 0, split: false }],
      parts: [mountDip(programmed, "B.e1")], jumpers: [],
    });
    const reload = file => parseFile(printFile(file), emptyLibrary()).data;
    const restored = reload(board);
    assert.deepEqual(restored.parts[0].part, programmed);
    const drawing = drawingFile(fromBoard(restored));
    assert.deepEqual(reload(drawing).symbols[0].part, programmed);
    for (const file of [board, drawing]) {
      const malformed = printFile(file).replace(programmed.image, programmed.image.slice(2));
      assert.throws(() => parseFile(malformed, emptyLibrary()));
    }
  }
});
