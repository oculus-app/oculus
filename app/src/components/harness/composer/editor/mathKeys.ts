import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { EditorState, Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

import { dollarPairing } from "@/components/documents/editor/math/dollarPairing";
import { readsCleanly } from "@/components/documents/editor/math/field/mathField";
import { emptyPair, mathAt } from "@/components/documents/editor/math/mathContext";
import { codeNewLine } from "@/lib/harness/codeDraft";
import { blocksOf } from "./blocks";
import { chipsOf } from "./chips";
import { fieldAvailable } from "./fieldLoad";
import { linkField } from "./links";
import { mathBlockAt, mathsOf, selectionInMathBlock } from "./maths";

/**
 * Typing maths as TeX source, where no visual field is open (before it can,
 * or on maths it cannot read; `field.ts` keeps the pair and price rules in
 * the field). A `$` opens a pair with the caret inside (`dollarPairing`, as
 * in a note, `$$` at a line's start too); a `$` typed in an empty pair makes
 * it a `$$` block on lines of its own, the caret inside; a `$` typed just
 * before inline maths' closing `$` steps over it, and one that would close a
 * `$` opened earlier on its line is that closer. A digit typed in an empty
 * pair drops its closing `$`, so a price stays text. Between a block's
 * delimiter lines Return adds a line keeping its indent, as in code, and
 * Backspace at the start of an empty block, or in an empty pair, removes it.
 * ArrowUp and ArrowDown go into a rendered block's TeX, not over it, unless
 * the field takes the block.
 */

/** Whether `pos` is between an empty pair's `$`s, outside code. */
export function inPair(state: EditorState, pos: number): boolean {
  return emptyPair(state, pos) != null && !blocksOf(state).some((b) => pos > b.from && pos < b.to);
}

/** An empty `$$` block, and where its caret goes (on its middle line). */
export const EMPTY_MATHS_BLOCK = { body: "$$\n\n$$", caret: 3 };

/** The change that puts `block` on lines of its own in place of `from`–`to`
 *  (on one line): text before it on the line ends that line, text after it
 *  starts the next, the spaces between dropped. The caret goes
 *  `block.caret` into its body. */
export function onOwnLines(state: EditorState, from: number, to: number, block: { body: string; caret: number }) {
  const line = state.doc.lineAt(from);
  const before = state.sliceDoc(line.from, from);
  const after = state.sliceDoc(to, line.to);
  const head = before.trim() ? "\n" : "";
  const tail = after.trim() ? "\n" : "";
  const start = head ? line.from + before.trimEnd().length : from;
  const end = tail ? line.to - after.trimStart().length : to;
  return {
    changes: { from: start, to: end, insert: `${head}${block.body}${tail}` },
    selection: { anchor: start + head.length + block.caret },
  };
}

/** The empty pair at the caret becomes an empty `$$` block, the caret on
 *  its middle line; text before or after it on the line goes onto lines of
 *  its own. False when the caret is in no empty pair. */
export function pairToBlock(view: EditorView): boolean {
  const { state } = view;
  const { main } = state.selection;
  const pos = main.head;
  if (state.selection.ranges.length !== 1 || !main.empty || !inPair(state, pos)) return false;
  view.dispatch({ ...onOwnLines(state, pos - 1, pos + 1, EMPTY_MATHS_BLOCK), userEvent: "input", scrollIntoView: true });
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

/** Whether a `$` typed at `pos` would close inline maths opened earlier on
 *  its line, by the grammar's (pandoc's) rule: not in code or maths already,
 *  and the maths it makes takes in no chip or link. */
function closesMaths(state: EditorState, pos: number): boolean {
  if (mathAt(state, pos) || blocksOf(state).some((b) => pos >= b.from && pos <= b.to)) return false;
  const typed = state.update({ changes: { from: pos, insert: "$" } }).state;
  const tree = ensureSyntaxTree(typed, pos + 1, 50) ?? syntaxTree(typed);
  let open = -1;
  tree.iterate({
    from: pos,
    to: pos + 1,
    enter(node) {
      if (node.name === "InlineMath" && node.to === pos + 1) open = node.from;
    },
  });
  if (open < 0) return false;
  const taken: { from: number; to: number }[] = chipsOf(state);
  for (const it = state.field(linkField).iter(); it.value; it.next()) taken.push({ from: it.from, to: it.to });
  return !taken.some((r) => r.from < pos && r.to > open);
}

/** A `$` that closes maths opened earlier on its line is typed as it is, with
 *  no pair of its own: `$2x+1` then `$` is `$2x+1$`. */
const closerTyped = EditorView.inputHandler.of((view, from, to, text) => {
  if (text !== "$" || from !== to || view.composing) return false;
  const { state } = view;
  const { main } = state.selection;
  if (state.selection.ranges.length !== 1 || !main.empty || main.head !== from || !closesMaths(state, from)) return false;
  view.dispatch({ changes: { from, insert: "$" }, selection: { anchor: from + 1 }, userEvent: "input.type", scrollIntoView: true });
  return true;
});

/** A digit typed in the empty pair at the caret takes the closing `$`'s
 *  place: a `$` followed at once by a digit is a price (`$5`), never maths.
 *  False when the caret is in no empty pair. */
export function priceInPair(view: EditorView, digits: string): boolean {
  const { state } = view;
  const { main } = state.selection;
  const from = main.head;
  if (!/^[0-9]/.test(digits) || state.selection.ranges.length !== 1 || !main.empty || !inPair(state, from)) return false;
  view.dispatch({ changes: { from, to: from + 1, insert: digits }, selection: { anchor: from + digits.length }, userEvent: "input.type", scrollIntoView: true });
  return true;
}

const priceTyped = EditorView.inputHandler.of((view, from, to, text) => {
  if (from !== to || view.composing || view.state.selection.main.head !== from) return false;
  return priceInPair(view, text);
});

/** The composer's typing handlers for maths, in the order they are tried. */
export const mathTyping: Extension = [typeOver, closerTyped, priceTyped, dollarPairing({ lineStart: "$$", inEmptyPair: pairToBlock })];

/** Where ArrowDown (`down`) or ArrowUp from the caret lands when it leaves
 *  its line for a drawn `$$` block's: on the block's first or last line of
 *  TeX, which opens it. CodeMirror would step over the block as one line.
 *  Null for a block the visual field takes, whose own keys
 *  (`enterBlock` in the note's `mathField/keys.ts`) open it at its near end. */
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
  if (fieldAvailable(state) && readsCleanly(state.sliceDoc(block.texFrom, block.texTo).trim(), true)) return null;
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
