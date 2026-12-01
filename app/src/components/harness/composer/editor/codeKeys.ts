import type { EditorView } from "@codemirror/view";

import { codeIndent, codeNewLine, typedFence, type CodeEdit } from "@/lib/harness/codeDraft";
import { blockAt, blocksOf, selectionInCode } from "./blocks";

/**
 * The keys a code block takes, ahead of the composer's: Return adds a line
 * keeping its indent, Tab indents and Shift+Tab outdents (Esc then Tab
 * leaves the box), Backspace at the start of an empty block removes it, and
 * nothing deletes or types into a fence line, so a block stays whole. Three
 * backticks and Return on a line of their own open a block.
 */

/** A code key's edit, as `codeDraft` computes it over the doc. */
function apply(view: EditorView, edit: CodeEdit) {
  view.dispatch({
    changes: { from: edit.start, to: edit.end, insert: edit.insert },
    selection: { anchor: edit.select[0], head: edit.select[1] },
    userEvent: "input",
    scrollIntoView: true,
  });
}

/** Three backticks (and a tag) and Return on a line of their own: the line
 *  becomes an empty block, closed, the caret inside. `fallback` is the tag
 *  when none is typed. */
export function openFence(view: EditorView, fallback: string): boolean {
  const { state } = view;
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  if (from !== to || from !== line.to || blockAt(state, from)) return false;
  if (blocksOf(state).some((b) => line.from >= b.from && line.from <= b.to)) return false;
  const tag = typedFence(line.text, fallback);
  if (tag == null) return false;
  const insert = `\`\`\`${tag}\n\n\`\`\``;
  view.dispatch({
    changes: { from: line.from, to: line.to, insert },
    selection: { anchor: line.from + 4 + tag.length },
    userEvent: "input",
    scrollIntoView: true,
  });
  return true;
}

/** A key inside or beside a block; true when it was the block's. `leaving`:
 *  Escape came just before, so Tab is the browser's. */
export function codeKey(view: EditorView, e: KeyboardEvent, leaving: boolean): boolean {
  const { state } = view;
  const { from, to, empty } = state.selection.main;
  const bare = !e.metaKey && !e.ctrlKey && !e.altKey;
  if (!bare) return false;
  const inCode = selectionInCode(state);
  const value = () => state.doc.toString();
  if (inCode && e.key === "Enter") {
    apply(view, codeNewLine(value(), from, to));
    return true;
  }
  if (inCode && e.key === "Tab" && !leaving) {
    apply(view, codeIndent(value(), from, to, e.shiftKey));
    return true;
  }
  if (!empty || (e.key !== "Backspace" && e.key !== "Delete")) return false;
  const block = blockAt(state, from);
  if (e.key === "Backspace" && block && from === block.codeFrom) {
    // An empty block goes, with the line break it stood on; a full one stays.
    if (block.codeTo === block.codeFrom) {
      const after = state.doc.sliceString(block.to, block.to + 1) === "\n";
      const cut = after ? { from: block.from, to: block.to + 1 } : { from: Math.max(0, block.from - 1), to: block.to };
      view.dispatch({ changes: cut, selection: { anchor: cut.from }, userEvent: "delete.block", scrollIntoView: true });
    }
    return true;
  }
  // A Delete that would take a header or a closing fence into a line.
  if (e.key === "Delete" && blocksOf(state).some((b) => from === b.from - 1 || (block === b && from === b.codeTo))) return true;
  // A Backspace that would join the line after a block onto its fence.
  if (e.key === "Backspace") {
    const fence = blocksOf(state).find((b) => from === b.to + 1);
    if (fence && state.doc.lineAt(from).length > 0) return true;
  }
  return false;
}

/** Typing that would land on a fence line goes beside the block instead: at
 *  the start of a header line, onto a line above it; on a closing line, onto
 *  a line below. True when it was placed here. */
export function fenceTyping(view: EditorView, from: number, to: number, text: string): boolean {
  if (from !== to) return false;
  const block = blocksOf(view.state).find((b) => from === b.from || (from >= b.closeFrom && from <= b.to));
  if (!block) return false;
  const above = from === block.from;
  const at = above ? block.from : block.to;
  const insert = above ? `${text}\n` : `\n${text}`;
  view.dispatch({
    changes: { from: at, insert },
    selection: { anchor: above ? at + text.length : at + insert.length },
    userEvent: "input.type",
    scrollIntoView: true,
  });
  return true;
}
