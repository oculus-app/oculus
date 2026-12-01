import { Facet, StateEffect, StateField, type EditorState, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { resolveLanguage } from "@/components/code/languages/languages";
import { entryFor } from "@/components/code/languages/order";
import { TooltipProvider } from "@/components/ui/tooltip";
import { fencedBlocks, type FencedBlock } from "@/lib/harness/codeDraft";
import { CodeHeader } from "./CodeHeader";

/**
 * The message's code blocks: each closed backtick fence (`fencedBlocks`, the
 * rules `codeSegments` reads a sent message by) drawn as a block. Its opening
 * line is a header (`CodeHeader`: the language and its picker) the caret
 * steps over; its closing line is hidden unless the caret is on it. The text
 * stays the fenced markdown as typed. A StateField, since the header and the
 * hidden fence change line heights; the doc is a message, so it is scanned
 * whole on each edit, and a caret move redraws only when it reaches or
 * leaves a closing line.
 */

interface Blocks {
  blocks: FencedBlock[];
  /** The closing line the caret is on, shown as typed. */
  revealed: number | null;
  deco: DecorationSet;
  atomic: DecorationSet;
}

const roots = new WeakMap<HTMLElement, Root>();

/** The tag a new block opens with (the box's `language`), read as a header's
 *  picker opens: the picker lists it first. */
export const newBlockLanguage = Facet.define<() => string, () => string>({
  combine: (values) => values[0] ?? (() => ""),
});

/** Opens the language picker of the block a transaction puts at this
 *  position (its opening fence's start): the + menu's insert. */
export const openPickerAt = StateEffect.define<number>();

/** A header's picker to open as the header is first drawn. Drawing takes it,
 *  so a redraw of the same header never opens it again. */
interface PickerRequest {
  pending: boolean;
}

class HeaderWidget extends WidgetType {
  readonly lang;
  constructor(
    readonly info: string,
    code: string,
    readonly request: PickerRequest | null = null,
  ) {
    super();
    this.lang = resolveLanguage(info, code);
  }

  /** A header with a request still pending is drawn afresh, never kept. */
  eq(other: HeaderWidget) {
    if (this.request?.pending || other.request?.pending) return false;
    return other.info === this.info && other.lang.label === this.lang.label && other.lang.auto === this.lang.auto;
  }

  toDOM(view: EditorView) {
    const dom = document.createElement("span");
    dom.className = "cm-cb-header";
    const open = !!this.request?.pending;
    if (this.request) this.request.pending = false;
    const root = createRoot(dom);
    root.render(
      createElement(TooltipProvider, {
        delayDuration: 500,
        children: createElement(CodeHeader, {
          lang: this.lang,
          open,
          first: () => entryFor(view.state.facet(newBlockLanguage)()),
          onPick: (tag: string) => pickLanguage(view, view.posAtDOM(dom), tag),
          onClosed: () => view.focus(),
        }),
      }),
    );
    roots.set(dom, root);
    return dom;
  }

  destroy(dom: HTMLElement) {
    const root = roots.get(dom);
    roots.delete(dom);
    // Deferred: CodeMirror may destroy widgets inside a React commit.
    if (root) queueMicrotask(() => root.unmount());
  }

  /** The header's own controls take their events. */
  ignoreEvent() {
    return true;
  }
}

/** Rewrites the fence at `pos`'s info string to `tag`; the caret goes to the
 *  end of its code. */
function pickLanguage(view: EditorView, pos: number, tag: string) {
  const block = view.state.field(blockField).blocks.find((b) => pos >= b.from && pos <= b.openTo);
  if (!block) return;
  const shift = tag.length - (block.openTo - block.infoFrom);
  view.dispatch({
    changes: { from: block.infoFrom, to: block.openTo, insert: tag },
    selection: { anchor: block.codeTo + shift },
    userEvent: "input.language",
    scrollIntoView: true,
  });
  view.focus();
}

const line = (cls: string) => Decoration.line({ class: cls });
const hidden = Decoration.replace({});
const skip = Decoration.mark({});

/** The closing line the caret is on, if any. */
function revealedIn(state: EditorState, blocks: FencedBlock[]): number | null {
  const { head } = state.selection.main;
  return blocks.find((b) => head >= b.closeFrom && head <= b.to)?.closeFrom ?? null;
}

/** The blocks' decorations; the block opening at `pickerAt` gets a header
 *  that opens its picker. */
function build(state: EditorState, blocks: FencedBlock[], revealed: number | null, pickerAt: number | null = null): Blocks {
  const deco: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  const doc = state.doc;
  for (const b of blocks) {
    deco.push(line("cm-cb cm-cb-head").range(b.from));
    const request = b.from === pickerAt ? { pending: true } : null;
    deco.push(Decoration.replace({ widget: new HeaderWidget(b.info, state.sliceDoc(b.codeFrom, b.closeFrom), request) }).range(b.from, b.openTo));
    // The caret steps from the line above straight into the code.
    atomic.push(skip.range(b.from > 0 ? b.from - 1 : b.from, Math.min(doc.length, b.openTo + 1)));
    for (let pos = b.openTo + 1; pos < b.closeFrom; pos = doc.lineAt(pos).to + 1) deco.push(line("cm-cb cm-cb-code").range(pos));
    const shown = revealed === b.closeFrom;
    deco.push(line(shown ? "cm-cb cm-cb-foot" : "cm-cb cm-cb-foot cm-cb-foot-hidden").range(b.closeFrom));
    if (!shown && b.to > b.closeFrom) deco.push(hidden.range(b.closeFrom, b.to));
  }
  return { blocks, revealed, deco: Decoration.set(deco, true), atomic: Decoration.set(atomic, true) };
}

export const blockField = StateField.define<Blocks>({
  create(state) {
    const blocks = fencedBlocks(state.doc.toString());
    return build(state, blocks, revealedIn(state, blocks));
  },
  update(value, tr) {
    if (tr.docChanged) {
      const blocks = fencedBlocks(tr.newDoc.toString());
      const pickerAt = tr.effects.find((e) => e.is(openPickerAt))?.value ?? null;
      return build(tr.state, blocks, revealedIn(tr.state, blocks), pickerAt);
    }
    if (!tr.selection) return value;
    const revealed = revealedIn(tr.state, value.blocks);
    return revealed === value.revealed ? value : build(tr.state, value.blocks, revealed);
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.deco),
    EditorView.atomicRanges.of((view) => view.state.field(f).atomic),
  ],
});

export const blocksOf = (state: EditorState): FencedBlock[] => state.field(blockField).blocks;

/** Whether the block has a line of code (one made here always does). */
const hasCode = (b: FencedBlock) => b.closeFrom > b.openTo + 1;

/** The block whose code holds `pos`, if any. */
export function blockAt(state: EditorState, pos: number): FencedBlock | null {
  return blocksOf(state).find((b) => hasCode(b) && pos >= b.codeFrom && pos <= b.codeTo) ?? null;
}

/** Whether the selection is wholly inside one block's code. */
export function selectionInCode(state: EditorState): boolean {
  const { from, to } = state.selection.main;
  const block = blockAt(state, from);
  return !!block && to <= block.codeTo;
}

/** Whether a range overlaps any block (code, header or fence). */
export function overlapsBlock(blocks: readonly FencedBlock[], from: number, to: number): boolean {
  return blocks.some((b) => from < b.to && to > b.from);
}
