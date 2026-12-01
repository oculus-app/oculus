import type { EditorState, Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { dollarPairing } from "@/components/documents/editor/math/dollarPairing";
import { emptyPair } from "@/components/documents/editor/math/mathContext";
import { codeNewLine } from "@/lib/harness/codeDraft";
import { blocksOf } from "./blocks";
import { mathBlockAt, mathsOf, selectionInMathBlock } from "./maths";

/**
 * Typing maths. A `$` opens a pair with the caret inside (`dollarPairing`, as
 * in a note, `$$` at a line's start too); a `$` typed in an empty pair makes
 * it a `$$` block on lines of its own, the caret inside; a `$` typed just
 * before inline maths' closing `$` steps over it. Between a block's
 * delimiter lines Return adds a line keeping its indent, as in code, and
 * Backspace at the start of an empty block, or in an empty pair, removes it.
 * ArrowUp and ArrowDown go into a rendered block's TeX, not over it.
 */

/** Whether `pos` is between an empty pair's `$`s, outside code. */
function inPair(state: EditorState, pos: number): boolean {
  return emptyPair(state, pos) != null && !blocksOf(state).some((b) => pos > b.from && pos < b.to);
}

/** The empty pair at the caret becomes an empty `$$` block, the caret on
 *  its middle line; text before or after it on the line goes onto lines of
 *  its own. False when the caret is in no empty pair. */
export function pairToBlock(view: EditorView): boolean {
  const { state } = view;
  const { main } = state.selection;
  const pos = main.head;
  if (state.selection.ranges.length !== 1 || !main.empty || !inPair(state, pos)) return false;
  const line = state.doc.lineAt(pos);
  const before = state.sliceDoc(line.from, pos - 1);
  const after = state.sliceDoc(pos + 1, line.to);
  const head = before.trim() ? "\n" : "";
  const tail = after.trim() ? "\n" : "";
  const from = head ? line.from + before.trimEnd().length : pos - 1;
  const to = tail ? line.to - after.trimStart().length : pos + 1;
  view.dispatch({
    changes: { from, to, insert: `${head}$$\n\n$$${tail}` },
    selection: { anchor: from + head.length + 3 },
    userEvent: "input",
    scrollIntoView: true,
  });
  return true;
}

/** A `$` typed just before inline maths' closing `$` steps over it. */
const typeOver = EditorView.inputHandler.of((view, from, to, text) => {
  if (text !== "$" || from !== to || view.composing) return false;
  const { state } = view;
  const { main } = state.selection;
  if (state.selection.ranges.length !== 1 || !main.empty || main.head !== from) return false;
  if (state.sliceDoc(from - 1, from) === "\\") return false;
  const closing = mathsOf(state).find((s) => !s.display && s.texTo === from);
  if (!closing) return pairToBlock(view);
  view.dispatch({ selection: { anchor: closing.to }, userEvent: "select", scrollIntoView: true });
  return true;
});

/** The composer's `$` handlers, in the order they are tried. */
export const mathTyping: Extension = [typeOver, dollarPairing({ lineStart: "$$", inEmptyPair: pairToBlock })];

/** Where ArrowDown (`down`) or ArrowUp from the caret lands when it leaves
 *  its line for a drawn `$$` block's: on the block's first or last line of
 *  TeX, which opens it. CodeMirror would step over the block as one line. */
function intoBlock(view: EditorView, down: boolean): number | null {
  const { state } = view;
  const { main } = state.selection;
  const line = state.doc.lineAt(main.head);
  const next = line.number + (down ? 1 : -1);
  if (next < 1 || next > state.doc.lines) return null;
  if (state.doc.lineAt(view.moveVertically(main, down).head).number === line.number) return null;
  const at = state.doc.line(next);
  const block = mathsOf(state).find((s) => s.block && (down ? s.from === at.from : state.doc.lineAt(s.to).from === at.from));
  if (!block) return null;
  const first = state.doc.lineAt(block.from).number;
  const last = state.doc.lineAt(block.to).number;
  // A bare `$$` line has no TeX: the line past it, when there is one.
  if (down) return last > first + 1 && state.doc.line(first).text.trim() === "$$" ? state.doc.line(first + 1).from : block.texFrom;
  return last > first + 1 && state.doc.line(last).text.trim() === "$$" ? state.doc.line(last - 1).to : block.texTo;
}

/** ArrowUp or ArrowDown into a rendered block beside the caret's line; true
 *  when it was taken. After the composer's keys, whose menus take arrows. */
export function mathArrow(view: EditorView, e: KeyboardEvent): boolean {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return false;
  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  const { ranges, main } = view.state.selection;
  if (ranges.length !== 1 || !main.empty) return false;
  const target = intoBlock(view, e.key === "ArrowDown");
  if (target == null) return false;
  view.dispatch({ selection: { anchor: target }, userEvent: "select", scrollIntoView: true });
  return true;
}

/** A key in a `$$` block or an empty pair, ahead of the composer's keys;
 *  true when it was taken. */
export function mathKey(view: EditorView, e: KeyboardEvent): boolean {
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  const { state } = view;
  const { from, to, empty } = state.selection.main;
  if (e.key === "Enter" && selectionInMathBlock(state)) {
    const edit = codeNewLine(state.doc.toString(), from, to);
    view.dispatch({
      changes: { from: edit.start, to: edit.end, insert: edit.insert },
      selection: { anchor: edit.select[0], head: edit.select[1] },
      userEvent: "input",
      scrollIntoView: true,
    });
    return true;
  }
  if (e.key !== "Backspace" || !empty) return false;
  if (inPair(state, from)) {
    view.dispatch({ changes: { from: from - 1, to: from + 1 }, userEvent: "delete.backward", scrollIntoView: true });
    return true;
  }
  const block = mathBlockAt(state, from);
  if (!block || from !== state.doc.line(state.doc.lineAt(block.from).number + 1).from) return false;
  if (state.sliceDoc(block.texFrom, block.texTo).trim()) return false;
  // An empty block goes, with the line break it stood on, as a code block does.
  const end = state.doc.lineAt(block.to).to;
  const after = state.sliceDoc(end, end + 1) === "\n";
  const cut = after ? { from: block.from, to: end + 1 } : { from: Math.max(0, block.from - 1), to: end };
  view.dispatch({ changes: cut, selection: { anchor: cut.from }, userEvent: "delete.block", scrollIntoView: true });
  return true;
}
