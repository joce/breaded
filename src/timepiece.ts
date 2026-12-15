import { Schema } from "effect";
import { compileBench, type Bench } from "./bench.js";
import { advanceClock } from "./clock.js";

export const Speed = Schema.Literals([1, 60, 3600]);
export const Transport = Schema.Union([Speed, Schema.Literals(["run", "pause"])]);
export const Playback = Schema.Struct({
  rate: Speed, last: Schema.NullOr(Schema.Int), fraction: Schema.Int, checkpoint: Schema.Boolean,
});
export type Playback = typeof Playback.Type;
export const stopped = (rate: Playback["rate"] = 1): Playback =>
  ({ rate, last: null, fraction: 0, checkpoint: false });

// The snapshot lives in the mounted ICs, so board files, schematic copies,
// the analyzer and the CLI all start from the same register values.
export function stepClock(bench: Bench, ticks: number, set?: string) {
  const result = advanceClock(compileBench(bench).circuit, ticks, set);
  const parts = bench.parts.map(item => {
    const { part } = item;
    return part.kind === "ic" && Object.hasOwn(result.counts, part.id)
      ? { ...item, part: { ...part, preset: result.counts[part.id]! } } : item;
  });
  return { ...result, bench: { ...bench, parts } };
}

/** Consume elapsed time at the old rate before a speed change or pause.
 * Keep the sub-second balance in integer simulated milliseconds. */
export function elapsed(play: Playback, request: typeof Transport.Type | "tick", now: number) {
  const at = Math.max(play.last ?? now, now);
  const total = play.fraction + (at - (play.last ?? at)) * play.rate;
  const ticks = Math.floor(total / 1000);
  const running = request === "run" || (play.last !== null && request !== "pause");
  const next: Playback = {
    last: running ? at : null, fraction: total % 1000,
    rate: typeof request === "number" ? request : play.rate,
    checkpoint: running && (play.last === null || (play.checkpoint && ticks === 0)),
  };
  return { ticks, next };
}
