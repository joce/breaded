import { Effect } from "effect";

/** Registration can succeed before the first install has finished caching. */
export const prepareOffline: Effect.Effect<boolean> = Effect.tryPromise(async signal => {
  const workers = navigator.serviceWorker;
  if (!workers) return false;
  const registration = await workers.register("/sw.js", { updateViaCache: "none" });
  const worker = registration.installing ?? registration.waiting ?? registration.active;
  if (!worker) return false;
  return new Promise<boolean>(resolve => {
    const check = () => {
      if (signal.aborted || worker.state === "activated" || worker.state === "redundant") {
        worker.removeEventListener("statechange", check);
        signal.removeEventListener("abort", check);
        resolve(worker.state === "activated");
      }
    };
    worker.addEventListener("statechange", check);
    signal.addEventListener("abort", check);
    check();
  });
}).pipe(Effect.timeout(30000), Effect.orElseSucceed(() => false));
