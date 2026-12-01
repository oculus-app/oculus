import type { EditorState, Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { ancestorAt } from "../syntax/syntax";
import { continuation, mathAt } from "./mathContext";

/** Characters a typed `$` may sit before and still open maths: the line's
 *  end, a space, or closing punctuation — not the middle of a word. */
const BEFORE_PAIR = /^$|^[\s)\]}.,;:!?]/;

/** What differs between the editors that pair `$`: the note's Live mode
 *  (`dollarTyping` in `live-preview/livePreview/edges.ts`) and the chat
 *  composer (`composer/editor/mathKeys.ts`). */
export interface DollarPairing {
  /** The pair a `$` writes at a line's start (container markup aside). */
  lineStart: string;
  /** A `$` typed in an empty pair; true when it was taken. */
  inEmptyPair: (view: EditorView) => boolean;
  /** Where text the browser types at `from` really goes. */
  typedAt?: (state: EditorState, from: number) => number;
  /** Text the pair needs on each side at `pos` to keep off its neighbours. */
  padding?: (state: EditorState, pos: number) => [string, string] | null;
}

/**
 * `$` opens inline maths at once: `$|$`, the caret between. Not after `\` or
 * `$`, in code, before the text of a word or with a selection, so a price or
 * an escaped `\$` stays a character.
 */
export function dollarPairing(opts: DollarPairing): Extension {
  return EditorView.inputHandler.of((view, typed, to, text) => {
    if (text !== "$" || typed !== to || view.composing || view.state.readOnly) return false;
    const { state } = view;
    const from = opts.typedAt ? opts.typedAt(state, typed) : typed;
    const { main } = state.selection;
    if (state.selection.ranges.length !== 1 || !main.empty || main.head !== from) return false;
    const ctx = mathAt(state, from);
    if (ctx) return ctx.node == null && opts.inEmptyPair(view);
    const pad = opts.padding?.(state, from) ?? ["", ""];
    const before = pad[0] ? "" : state.sliceDoc(from - 1, from);
    if (before === "\\" || before === "$") return false;
    if (!pad[1] && !BEFORE_PAIR.test(state.sliceDoc(from, from + 1))) return false;
    if (ancestorAt(state, from, (n) => n.name === "InlineCode" || n.name === "FencedCode" || n.name === "CodeBlock")) {
      return false;
    }
    const lineBefore = pad[0] ? "" : state.sliceDoc(state.doc.lineAt(from).from, from);
    const pair = continuation(lineBefore).length === lineBefore.length ? opts.lineStart : "$$";
    view.dispatch({
      changes: { from, insert: pad[0] + pair + pad[1] },
      selection: { anchor: from + pad[0].length + pair.length / 2 },
      scrollIntoView: true,
      userEvent: "input.type",
    });
    return true;
  });
}
