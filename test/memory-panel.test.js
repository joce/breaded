import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Layer } from "effect";
import { TestFiles } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { analyzeBench } from "../dist/bench.js";
import { MemoryPanel } from "../dist/memory-panel.js";
import board from "../examples/memory-board.breaded.json" with { type: "json" };

const circuit = analyzeBench(board.data).circuit;
const props = { id: "RAM", kind: "RAM16", image: "00".repeat(16), circuit };
const run = body => Effect.gen(function* () {
  const root = yield* TestHost.mount(MemoryPanel, props);
  yield* body(root);
}).pipe(Effect.provide(Layer.merge(TestHost.layer(), TestFiles.layer)), Effect.scoped, Effect.runPromise);

test("the memory inspector commits a single byte or the result at an explicit simulation time", () => run(function* (root) {
  root.send({ _tag: "Time", value: "99" });
  root.send({ _tag: "Keep" });
  yield* TestHost.settle;
  assert.equal(root.emitted.length, 0);
  root.send({ _tag: "Time", value: "100" });
  root.send({ _tag: "Keep" });
  yield* TestHost.settle;
  assert.equal(root.emitted[0].image, "00".repeat(15) + "5A");
  root.send({ _tag: "Address", value: "0F" });
  root.send({ _tag: "Byte", value: "fe" });
  root.send({ _tag: "Set" });
  yield* TestHost.settle;
  assert.equal(root.emitted[1].image, "00".repeat(15) + "FE");
  assert.equal(root.model().pending, root.emitted[1].image);
  root.setProps({ ...props, image: root.emitted[1].image });
  yield* TestHost.settle;
  assert.equal(root.model().pending, "");
  assert.equal(root.model().status, "Byte set.");
  assert.equal(root.model().byte, "FE");
  assert.equal(root.model().address, "0F");
}));

test("binary and hex downloads load back in address order and malformed files never program a chip", () => run(function* (root) {
  const image = "00".repeat(15) + "AB";
  root.setProps({ ...props, image });
  yield* TestHost.settle;
  root.send({ _tag: "Download", binary: true });
  root.send({ _tag: "Download", binary: false });
  yield* TestHost.settle;
  const files = yield* TestFiles.downloads;
  assert.deepEqual(files.map(file => file.name), ["RAM.bin", "RAM.hex"]);
  assert.deepEqual(yield* Effect.promise(() => files[0].bytes()), new Uint8Array(16).fill(171, 15));
  assert.equal((yield* Effect.promise(() => files[1].text())).trim(), image);
  root.setProps(props);
  yield* TestHost.settle;
  root.send({ _tag: "Read", file: new File(["AB".repeat(15)], "short.hex") });
  yield* TestHost.settle;
  assert.match(root.model().error, /16 bytes/);
  assert.equal(root.emitted.length, 0);
  for (const file of files) {
    root.send({ _tag: "Read", file });
    yield* TestHost.settle;
  }
  assert.deepEqual(root.emitted.map(event => event.image), [image, image]);
}));

test("typing a byte or choosing another chip interrupts a pending image read", () => run(function* (root) {
  for (const changeChip of [false, true]) {
    let canceled = false;
    class SlowFile extends File {
      stream() {
        return new ReadableStream({ cancel() { canceled = true; } });
      }
    }
    root.send({ _tag: "Read", file: new SlowFile([], "slow.bin") });
    yield* TestHost.settle;
    assert.equal(canceled, false);
    if (changeChip) root.setProps({ id: "ROM", kind: "EEPROM256", image: circuit.parts.find(p => p.id === "ROM").image, circuit });
    else root.send({ _tag: "Byte", value: "AA" });
    yield* TestHost.settle;
    assert.equal(canceled, true);
    assert.equal(root.emitted.length, 0);
    assert.equal(root.model().byte, changeChip ? "FF" : "AA");
  }
}));
