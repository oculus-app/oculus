import type { ModelMode } from "./modes";

/** One mode's result in the window. A failed call is not kept, so choosing
 *  the mode again asks again. */
export type Entry =
  | { status: "loading"; requestId: number }
  | { status: "done"; text: string }
  | { status: "error"; message: string };

export type Entries = Partial<Record<ModelMode, Entry>>;

/** The mode to start, if it has no entry yet or its last call failed. */
export function needsCall(entries: Entries, mode: ModelMode): boolean {
  const entry = entries[mode];
  return !entry || entry.status === "error";
}
