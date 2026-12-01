import type { EditorState } from "@codemirror/state";

import { fieldReady } from "@/components/documents/editor/math/field/mathField";

/**
 * The visual field's code (`fieldParts.ts`), loaded once, on the first box
 * mounted after the maths engine is up, so the chat page does not carry it.
 * Until it is here the box edits maths as TeX source, as before the engine.
 */

type Parts = typeof import("./fieldParts");

let parts: Parts | null = null;
let loading: Promise<Parts> | null = null;

/** The field's code, starting its load the first time. */
export function loadFieldParts(): Promise<Parts> {
  loading ??= import("./fieldParts").then(
    (loaded) => (parts = loaded),
    (error) => {
      // A failed load is tried again by the next box.
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** The field's code, or null while it loads. */
export const fieldParts = (): Parts | null => parts;

/** The field can open in this box: the engine and its code are here. */
export const fieldAvailable = (state: EditorState): boolean => parts != null && fieldReady(state);
