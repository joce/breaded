import { Effect } from "effect";
import type { Bench } from "./bench.js";
import { fromBoard, matchesBoard } from "./convert.js";
import { checkDrawing, type Drawing } from "./drawing.js";

/** Keep the layout engine off the UI thread, including its initialization.
 * Cancel, failure and timeout all release the worker before another copy. */
export function generateDrawing(bench: Bench): Effect.Effect<Drawing, Error> {
  return Effect.acquireUseRelease(
    Effect.try(() => new Worker(new URL("./layout-worker.ts", import.meta.url), { type: "module" })),
    worker => Effect.callback<Drawing, Error>(resume => {
      const failed = () => resume(Effect.fail(new Error("Layout worker unavailable.")));
      worker.onerror = failed;
      worker.onmessageerror = failed;
      worker.onmessage = (event: MessageEvent<unknown>) => resume(Effect.try({
        try: () => {
          const drawing = checkDrawing(event.data);
          if (!matchesBoard(drawing, bench)) throw new Error("Schematic does not match this board.");
          return drawing;
        },
        catch: () => new Error("Invalid layout response."),
      }));
      try { worker.postMessage(bench); }
      catch { failed(); }
    }),
    worker => Effect.sync(() => worker.terminate()),
  ).pipe(
    Effect.timeout("30 seconds"),
    Effect.catch(() => Effect.try({
      try: () => fromBoard(bench),
      catch: () => new Error("Could not convert this board."),
    })),
  );
}
