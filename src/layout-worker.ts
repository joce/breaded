import { Effect } from "effect";
import { checkBench } from "./bench.js";
import { autoPlace } from "./layout.js";

// One job per worker. Only a complete, verified Drawing crosses back to the UI.
self.onmessage = (event: MessageEvent<unknown>) => {
  Effect.runFork(Effect.try(() => checkBench(event.data)).pipe(
    Effect.flatMap(autoPlace),
    Effect.matchCause({ onSuccess: drawing => self.postMessage(drawing), onFailure: () => self.postMessage(null) }),
  ));
};
