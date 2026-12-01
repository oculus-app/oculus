import type { EditorView } from "@codemirror/view";

import { maskedText } from "@/components/harness/mentions/chunks";
import type { AnchorAt } from "@/components/harness/mentions/types";
import { writeCode, type CodeDraft } from "@/lib/harness/codeDraft";
import { chipsOf, chunksOf } from "./chips";
import type { ComposerEditorProps } from "./ComposerEditor";
import type { ComposerHistory } from "./history";

/** What the editor's extensions and handle share; `props` is the latest render's. */
export interface EditorCtx {
  view: EditorView | null;
  props: ComposerEditorProps;
  history: ComposerHistory | null;
  /** A plain field's draft as last reported, and the code it holds, if any. */
  plain: { draft: string; code: CodeDraft | null };
  /** Whether anything has changed the text since mount; a late catalogue
   *  only redraws a box that still holds what it loaded. */
  touched: boolean;
}

/** A plain field's draft for what it holds. */
export function plainDraft(ctx: EditorCtx, doc: string): string {
  const code = ctx.plain.code;
  return code ? writeCode(code.language, doc) : doc;
}

/** Tells the caller what the box holds now. */
export function report(ctx: EditorCtx, view: EditorView) {
  const state = view.state;
  const text = state.doc.toString();
  const caret = state.selection.main.head;
  const anchor: AnchorAt = (offset) => {
    const r = view.coordsAtPos(offset, 1) ?? view.coordsAtPos(offset, -1);
    return r ? { left: r.left, top: r.top, bottom: r.bottom } : null;
  };
  if (ctx.props.plain) {
    const draft = plainDraft(ctx, text);
    ctx.plain.draft = draft;
    ctx.props.onEdit(draft, caret, draft, [], anchor);
    return;
  }
  const chunks = chunksOf(state);
  const skills = chipsOf(state).flatMap((c) => (c.chunk.kind === "skill" ? [c.chunk.name] : []));
  ctx.props.onEdit(text, caret, maskedText(chunks), skills, anchor);
}

