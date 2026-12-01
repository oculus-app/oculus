import { StateEffect, StateField, type EditorState, type Range } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

import { AttachmentChip } from "@/components/markdown/AttachmentChip";
import { CheckedFileChip } from "@/components/markdown/CheckedFileChip";
import { TooltipProvider } from "@/components/ui/tooltip";
import { chunkText, isAtomic, normalize, oneBreak, type AtomChunk, type Chunk } from "@/components/harness/mentions/chunks";
import { SkillChip } from "@/components/harness/mentions/SkillChip";
import { blocksOf, overlapsBlock } from "./blocks";

/**
 * The composer's chips: replace decorations over the message text a chip
 * stands for (a backticked path, `/name`), drawn by the chat's own
 * `CheckedFileChip`, `AttachmentChip` and `SkillChip`, each in a React root.
 * Which runs are chips is the editor's to say, not the text's: a typed or
 * pasted `/review` stays words, and so does any run inside a code block. A
 * change that reaches into a chip unmakes it.
 */

/** A chip and the message range it covers. */
export interface ChipAt {
  from: number;
  to: number;
  chunk: AtomChunk;
}

const roots = new WeakMap<HTMLElement, Root>();

class ChipWidget extends WidgetType {
  constructor(readonly chunk: AtomChunk) {
    super();
  }

  eq(other: ChipWidget) {
    return chunkText(other.chunk) === chunkText(this.chunk) && other.chunk.kind === this.chunk.kind;
  }

  toDOM() {
    const dom = document.createElement("span");
    dom.className = "cm-composer-chip";
    const c = this.chunk;
    const chip =
      c.kind === "skill"
        ? createElement(SkillChip, { name: c.name })
        : c.kind === "attachment"
          ? createElement(AttachmentChip, { path: c.path })
          : createElement(CheckedFileChip, { path: c.path });
    const root = createRoot(dom);
    // Outside the app's tree, so an unresolved chip's tooltip needs a provider.
    root.render(createElement(TooltipProvider, { delayDuration: 500, children: chip }));
    roots.set(dom, root);
    return dom;
  }

  destroy(dom: HTMLElement) {
    const root = roots.get(dom);
    roots.delete(dom);
    // Deferred: CodeMirror may destroy widgets inside a React commit.
    if (root) queueMicrotask(() => root.unmount());
  }

  /** A press on a chip places the caret beside it, as on text. */
  ignoreEvent() {
    return false;
  }
}

const chipMark = (chunk: AtomChunk) => Decoration.replace({ widget: new ChipWidget(chunk) });
const chunkOf = (deco: Decoration) => (deco.spec.widget as ChipWidget).chunk;

/** Every chip, replaced. */
export const setChips = StateEffect.define<ChipAt[]>();

export const chipField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(chips, tr) {
    const blocks = tr.docChanged || tr.effects.length ? blocksOf(tr.state) : [];
    for (const e of tr.effects) if (e.is(setChips)) return build(e.value.filter((c) => !overlapsBlock(blocks, c.from, c.to)));
    if (!tr.docChanged) return chips;
    const kept: Range<Decoration>[] = [];
    const cursor = chips.map(tr.changes).iter();
    for (; cursor.value; cursor.next()) {
      const chunk = chunkOf(cursor.value);
      // A chip a fence has taken into its code is its text again.
      if (tr.newDoc.sliceString(cursor.from, cursor.to) !== chunkText(chunk) || overlapsBlock(blocks, cursor.from, cursor.to)) continue;
      kept.push(cursor.value.range(cursor.from, cursor.to));
    }
    return Decoration.set(kept);
  },
  provide: (f) => [EditorView.decorations.from(f), EditorView.atomicRanges.of((view) => view.state.field(f))],
});

function build(chips: ChipAt[]): DecorationSet {
  return Decoration.set(
    chips.map((c) => chipMark(c.chunk).range(c.from, c.to)),
    true,
  );
}

/** The chips in order. */
export function chipsOf(state: EditorState): ChipAt[] {
  const out: ChipAt[] = [];
  const cursor = state.field(chipField).iter();
  for (; cursor.value; cursor.next()) out.push({ from: cursor.from, to: cursor.to, chunk: chunkOf(cursor.value) });
  return out;
}

/** The message from `from` to `to` as chunks: text runs and the chips wholly
 *  inside. */
export function chunksOf(state: EditorState, from = 0, to = state.doc.length): Chunk[] {
  const out: Chunk[] = [];
  let at = from;
  for (const c of chipsOf(state)) {
    if (c.to <= from || c.from >= to) continue;
    if (c.from < from || c.to > to) continue;
    out.push({ kind: "text", text: state.sliceDoc(at, c.from) });
    out.push(c.chunk);
    at = c.to;
  }
  out.push({ kind: "text", text: state.sliceDoc(at, to) });
  return normalize(out);
}

/** Chunks laid out as message text and the chips over it; a link is text,
 *  drawn by `links.ts`. */
export function layout(chunks: Chunk[]): { text: string; chips: ChipAt[] } {
  let text = "";
  const chips: ChipAt[] = [];
  for (const c of chunks) {
    const s = c.kind === "text" ? oneBreak(c.text) : chunkText(c);
    if (isAtomic(c)) chips.push({ from: text.length, to: text.length + s.length, chunk: c });
    text += s;
  }
  return { text, chips };
}

/** Whether two chip lists are the same chips in the same places. */
export function sameChips(a: readonly ChipAt[], b: readonly ChipAt[]): boolean {
  return a.length === b.length && a.every((c, i) => c.from === b[i].from && c.to === b[i].to && chunkText(c.chunk) === chunkText(b[i].chunk) && c.chunk.kind === b[i].chunk.kind);
}

/** The skill chip that ends at `pos` (`side` -1) or starts there (1). */
export function skillBeside(state: EditorState, pos: number, side: -1 | 1): boolean {
  return chipsOf(state).some((c) => c.chunk.kind === "skill" && (side < 0 ? c.to === pos : c.from === pos));
}
