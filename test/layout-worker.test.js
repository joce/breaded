import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Effect, Fiber } from "effect";
import { fromBoard } from "../dist/convert.js";
import { generateDrawing } from "../dist/generate-drawing.js";
import { readBoard } from "../dist/portable.js";

const { data: board } = readBoard(JSON.parse(readFileSync("examples/timer-board.breaded.json", "utf8")));

function fakeWorker(t, post) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "Worker");
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "Worker", previous);
    else delete globalThis.Worker;
  });
  const terminated = t.mock.fn();
  globalThis.Worker = class {
    terminate = terminated;
    postMessage(message) { post(this, message); }
  };
  return terminated;
}

test("cancelling the layout interrupts work without publishing a fallback", async t => {
  const ready = Promise.withResolvers();
  const terminated = fakeWorker(t, worker => ready.resolve(worker));
  const delivered = t.mock.fn();
  const fiber = Effect.runFork(generateDrawing(board).pipe(Effect.tap(d => Effect.sync(() => delivered(d)))));
  const worker = await ready.promise;
  await Effect.runPromise(Fiber.interrupt(fiber));
  worker.onmessage({ data: fromBoard(board) });
  assert.equal(terminated.mock.callCount(), 1);
  assert.equal(delivered.mock.callCount(), 0);
});

test("worker errors, malformed output and failed message delivery release the worker and use safe tracks", async t => {
  const expected = fromBoard(board);
  const failures = [
    worker => worker.onerror(),
    worker => worker.onmessage({ data: null }),
    worker => worker.onmessage({ data: { ...expected, wires: [] } }),
    worker => worker.onmessage({ data: { symbols: [], wires: [], junctions: [] } }),
    () => { throw new Error("Cannot clone"); },
  ];
  const terminated = fakeWorker(t, worker => failures.shift()(worker));
  for (let i = 1; failures.length; i++) {
    assert.deepEqual(await Effect.runPromise(generateDrawing(board)), expected);
    assert.equal(terminated.mock.callCount(), i);
  }
});
