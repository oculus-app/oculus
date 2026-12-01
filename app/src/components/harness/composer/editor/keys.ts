import { standardKeymap } from "@codemirror/commands";
import { Prec, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";

import { noFunctionKeyText } from "@/components/documents/editor/core/noFunctionKeyText";
import { copiedChunks, writeSelection } from "@/components/harness/mentions/clipboard";
import { chunksText, oneBreak, pasteAt } from "@/components/harness/mentions/chunks";
import type { BoxKey } from "@/components/harness/mentions/types";
import { attachableFiles } from "@/lib/harness/attachments";
import { hasControlChars } from "@/lib/harness/controlChars";
import { isMac } from "@/lib/platform";
import { selectionInCode } from "./blocks";
import { chunksOf, skillBeside } from "./chips";
import { codeKey, fenceTyped, fenceTyping } from "./codeKeys";
import { selectionInBlock, type EditorCtx } from "./ctx";
import { commit } from "./handle";
import { mathArrow, mathKey, mathTyping } from "./mathKeys";

/**
 * The composer's keys and clipboard. The caller's `onKeyDown` (the
 * composer's chain: menu, tray, stash, history, Enter) sees each key first,
 * except one that belongs to an IME composition: WebKit sends the Enter that
 * accepts one after `compositionend`, with only keyCode 229 to say so. A
 * code block's keys come before the chain (`codeKeys.ts`), then a `$$`
 * block's (`mathKeys.ts`), so Return in either adds a line in every box.
 * What the chain leaves, the box does: its own undo, arrows into a rendered
 * `$$` block, and a line break for Return. Keys in an open maths field never
 * come here: they are the field's (`field.ts`).
 */

/** `e` as `onKeyDown` takes it. */
function boxKey(e: KeyboardEvent, inCode: boolean): BoxKey {
  return {
    inCode,
    key: e.key,
    shiftKey: e.shiftKey,
    metaKey: e.metaKey,
    ctrlKey: e.ctrlKey,
    altKey: e.altKey,
    repeat: e.repeat,
    nativeEvent: e,
    get defaultPrevented() {
      return e.defaultPrevented;
    },
    preventDefault: () => e.preventDefault(),
    stopPropagation: () => e.stopPropagation(),
  };
}

/** A line break, a step of its own in the undo history. */
function lineBreak(view: EditorView): boolean {
  view.dispatch(view.state.replaceSelection("\n"), { userEvent: "input", scrollIntoView: true });
  return true;
}

export function composerKeys(ctx: EditorCtx): Extension {
  /** Esc was the last key, so a code block's Tab leaves the box. */
  let leaving = false;

  function keydown(e: KeyboardEvent, view: EditorView): boolean {
    if (e.isComposing || e.keyCode === 229 || view.composing) return true;
    const props = ctx.props;
    const left = leaving;
    if (e.key !== "Shift") leaving = e.key === "Escape";
    if (codeKey(view, e, left) || mathKey(view, e)) {
      e.preventDefault();
      return true;
    }
    props.onKeyDown?.(boxKey(e, selectionInBlock(view.state)));
    if (e.defaultPrevented) return true;
    if (mathArrow(view, e)) {
      e.preventDefault();
      return true;
    }

    const mod = isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const lower = e.key.toLowerCase();
    if (mod && !e.altKey && (lower === "z" || (!isMac && lower === "y"))) {
      e.preventDefault();
      ctx.history?.step(view, lower === "y" || e.shiftKey);
      return true;
    }
    return false;
  }

  /** Text typed straight against a skill chip gets a space, so the draft
   *  keeps its `/name` as a word; the third backtick on a line opens a code
   *  block, and text typed on a fence line goes beside its block. Control
   *  characters are refused. */
  const typed = EditorView.inputHandler.of((view, from, to, text) => {
    if (hasControlChars(text)) return true;
    if (view.composing || from !== to) return false;
    if (fenceTyped(view, from, to, text, ctx.props.language ?? "")) return true;
    if (fenceTyping(view, from, to, text)) return true;
    const lead = skillBeside(view.state, from, -1) && !/^\s/.test(text);
    const trail = skillBeside(view.state, to, 1) && !/\s$/.test(text);
    if (!lead && !trail) return false;
    const insert = `${lead ? " " : ""}${text}${trail ? " " : ""}`;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: from + insert.length - (trail ? 1 : 0) },
      userEvent: "input.type",
      scrollIntoView: true,
    });
    return true;
  });

  const clipboard = EditorView.domEventHandlers({
    copy(e, view) {
      return copy(e, view, false);
    },
    cut(e, view) {
      return copy(e, view, true);
    },
    paste(e, view) {
      const data = e.clipboardData;
      if (!data) return false;
      const files = ctx.props.onFiles ? attachableFiles(data.files) : [];
      if (files.length) {
        e.preventDefault();
        ctx.props.onFiles?.(files);
        return true;
      }
      e.preventDefault();
      const own = copiedChunks(data, ctx.props.skills ?? null);
      const { from, to } = view.state.selection.main;
      // Code takes a paste as text, chips spelled out, whatever its length.
      if (selectionInCode(view.state)) {
        const text = oneBreak(own ? chunksText(own) : data.getData("text/plain"));
        view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.paste", scrollIntoView: true });
        return true;
      }
      if (own) {
        const chunks = chunksOf(view.state);
        const cut = from === to ? chunks : chunksOf(view.state.update({ changes: { from, to } }).state);
        const next = pasteAt(cut, from, own);
        commit(view, next.chunks, next.caret, { focus: true, scan: "all" });
        return true;
      }
      const plain = oneBreak(data.getData("text/plain"));
      if (!plain || ctx.props.onPasteText?.(plain)) return true;
      const lead = from === to && skillBeside(view.state, from, -1) && !/^\s/.test(plain);
      const trail = from === to && skillBeside(view.state, to, 1) && !/\s$/.test(plain);
      const insert = `${lead ? " " : ""}${plain}${trail ? " " : ""}`;
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor: from + insert.length },
        userEvent: "input.paste",
        scrollIntoView: true,
      });
      return true;
    },
    // Files dropped on the box are the composer's (`useAttachments`), never
    // their contents as text.
    drop(e) {
      return (e.dataTransfer?.files.length ?? 0) > 0;
    },
  });

  /** The selection as the message spells it and as chunks; a cut takes it. */
  function copy(e: ClipboardEvent, view: EditorView, cut: boolean): boolean {
    const { from, to } = view.state.selection.main;
    if (!e.clipboardData) return false;
    // An empty selection copies nothing, not CodeMirror's whole line.
    e.preventDefault();
    if (from === to) return true;
    writeSelection(e.clipboardData, chunksOf(view.state, from, to));
    if (cut) view.dispatch({ changes: { from, to }, userEvent: "delete.cut", scrollIntoView: true });
    return true;
  }

  return [
    Prec.highest(EditorView.domEventHandlers({ keydown })),
    Prec.highest(clipboard),
    typed,
    mathTyping,
    noFunctionKeyText,
    keymap.of([
      { key: "Enter", run: lineBreak },
      { key: "Shift-Enter", run: lineBreak },
    ]),
    keymap.of(standardKeymap),
  ];
}
