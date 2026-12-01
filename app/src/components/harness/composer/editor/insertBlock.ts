import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import { emptyPair } from "@/components/documents/editor/math/mathContext";
import { blocksOf, openPickerAt } from "./blocks";
import { chipsOf } from "./chips";
import { emptyFence } from "./codeKeys";
import { EMPTY_MATHS_BLOCK, onOwnLines } from "./mathKeys";
import { mathsOf } from "./maths";

/**
 * A block put in from outside the text (the composer's + menu): an empty code
 * block or `$$` block, built as typing builds one (`emptyFence`,
 * `onOwnLines`), so it behaves as a typed one from then on.
 */

/** Where a block meant for `pos` goes: after the code block or maths `pos`
 *  is in, or the chips it is against, never inside them. */
function spotFor(state: EditorState, pos: number): number {
  const code = blocksOf(state).find((b) => pos >= b.from && pos <= b.to);
  if (code) return code.to;
  const maths = mathsOf(state).find((s) => pos >= s.texFrom && pos <= s.texTo);
  if (maths) return maths.block ? state.doc.lineAt(maths.to).to : maths.to;
  if (emptyPair(state, pos)) return pos + 1;
  let at = pos;
  for (const chip of chipsOf(state)) if (chip.from === at || chip.to === at) at = chip.to;
  return at;
}

/** Puts an empty block at the caret the box keeps, on lines of its own, in
 *  one transaction (one undo step); the caret lands inside it and the box
 *  takes focus. `language` is a code block's fence tag, empty for none;
 *  `pickLanguage` opens the new code block's language picker as its header
 *  is drawn (`openPickerAt`). */
export function insertBlock(view: EditorView, kind: "code" | "maths", language = "", pickLanguage = false) {
  const { state } = view;
  const at = spotFor(state, state.selection.main.head);
  const block = kind === "code" ? emptyFence(language) : EMPTY_MATHS_BLOCK;
  const placed = onOwnLines(state, at, at, block);
  const opens = kind === "code" && pickLanguage;
  view.dispatch({
    ...placed,
    effects: opens ? openPickerAt.of(placed.selection.anchor - block.caret) : [],
    userEvent: "input.block",
    scrollIntoView: true,
  });
  view.focus();
}
