import { Effect } from "effect";

export const keys = {
  board: "breaded.bench.v1",
  copy: "breaded.board-copy.v1",
  schematic: "breaded.schematic.v1",
  lesson: "breaded.first-light.v1",
  library: "breaded.library.v1",
} as const;

export type StoragePort = Pick<Storage, "getItem" | "setItem">;
export const browserStorage: StoragePort = {
  getItem: key => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
};

/** Reject stale tabs before they overwrite a newer draft or a replaced board copy. */
export function writeDraft(key: string, text: string, expected: string | null, storage = browserStorage) {
  return Effect.try(() => {
    if (storage.getItem(key) !== expected) return "conflict" as const;
    storage.setItem(key, text);
    return "saved" as const;
  }).pipe(Effect.orElseSucceed(() => "blocked" as const));
}
