import { Annotation, type EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

import { visualMath } from "@/components/documents/editor/math/field/mathField";
import { maskedText } from "@/components/harness/mentions/chunks";
import type { AnchorAt } from "@/components/harness/mentions/types";
import { fencedBlocks } from "@/lib/harness/codeDraft";
import { blocksOf, selectionInCode } from "./blocks";
import { chipsOf, chunksOf } from "./chips";
import type { ComposerEditorProps } from "./ComposerEditor";
import type { ComposerHistory } from "./history";
import { mathsOf, selectionInMathBlock } from "./maths";

/** What the editor's extensions and handle share; `props` is the latest render's. */
export interface EditorCtx {
  view: EditorView | null;
  props: ComposerEditorProps;
  history: ComposerHistory | null;
  /** The draft as last reported, so a `draft` the box did not report is
   *  known as one from outside. */
  draft: string;
  /** Whether anything has changed the text since mount; a late catalogue
   *  only redraws a box that still holds what it loaded. */
  touched: boolean;
}

/** A change the box made on its own, which `onEdit` does not hear of. */
export const quiet = Annotation.define<boolean>();

/** Stands in for each character of code and maths in `masked`. */
const MASK = "\ufffc";

/** Where the caret goes when the box is filled or focused: the end, or the
 *  end of the code when `text` ends with a code block. */
export function endOffset(text: string): number {
  const blocks = fencedBlocks(text);
  const last = blocks[blocks.length - 1];
  return last && last.to === text.length && last.closeFrom > last.openTo + 1 ? last.codeTo : text.length;
}

/** Whether the selection is in a code block's code, between a `$$`
 *  block's delimiter lines or in a block's visual field, where Return adds
 *  a line and ⌘↩ sends. */
export const selectionInBlock = (state: EditorState) =>
  selectionInCode(state) || selectionInMathBlock(state) || !!visualMath(state)?.block;

/** Tells the caller what the box holds now. */
export function report(ctx: EditorCtx, view: EditorView) {
  const state = view.state;
  const text = state.doc.toString();
  ctx.draft = text;
  const caret = state.selection.main.head;
  const anchor: AnchorAt = (offset) => {
    const r = view.coordsAtPos(offset, 1) ?? view.coordsAtPos(offset, -1);
    return r ? { left: r.left, top: r.top, bottom: r.bottom } : null;
  };
  const skills = chipsOf(state).flatMap((c) => (c.chunk.kind === "skill" ? [c.chunk.name] : []));
  // Code and maths open no menu: their `@` and `/` are code and TeX, and
  // the field's maths too while what it has typed is not yet maths (`$@ $`).
  let masked = maskedText(chunksOf(state));
  const field = visualMath(state);
  const ranges = [...blocksOf(state), ...mathsOf(state), ...(field ? [{ from: field.start, to: field.end }] : [])];
  for (const r of ranges) masked = masked.slice(0, r.from) + MASK.repeat(r.to - r.from) + masked.slice(r.to);
  ctx.props.onEdit(text, caret, masked, skills, anchor, selectionInBlock(state));
}
