import { syntaxTree } from "@codemirror/language";
import { StateEffect, StateField, type EditorState, type Range } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";

import { MathWidget, mathsSettled, mathsWatcher } from "@/components/documents/editor/live-preview/widgets/math";
import { mathContextOf, ownsLines } from "@/components/documents/editor/math/mathContext";
import { math as mathTheme } from "@/components/documents/editor/theme/math";
import { blocksOf, overlapsBlock } from "./blocks";
import { chipField, chipsOf } from "./chips";
import { linkField } from "./links";

/**
 * The message's maths: each closed `$…$` and `$$…$$` the grammar finds
 * (`DollarMathSyntax` in `syntax.ts`, pandoc's rule, so "$5 and $10" is
 * text) drawn by the note's `MathWidget` through the maths engine, a `$$`
 * block on lines of its own as a block. While the box has focus and the
 * selection touches one, its TeX shows as typed; a press on a rendering puts
 * the caret in its TeX. Maths over a chip, a link or a code block is left as
 * text. Until the engine loads, a rendering is its source, muted; TeX that
 * does not render is its source in the error colour. A StateField, since a
 * block changes line heights; it re-reads the tree only when the doc or the
 * tree changes, and a caret move redraws only when what shows as TeX does.
 */

/** A closed maths span. */
export interface MathSpan {
  /** The whole maths, delimiters included. */
  from: number;
  to: number;
  /** Its TeX, between the delimiters. */
  texFrom: number;
  texTo: number;
  /** `$$…$$`, rendered in display style. */
  display: boolean;
  /** Drawn over its whole lines, as a block. */
  block: boolean;
  /** Drawn at all: a `$$` block over several lines of a quote or list item
   *  stays its source, as in a note. */
  drawn: boolean;
}

interface Maths {
  spans: readonly MathSpan[];
  focused: boolean;
  /** The spans whose TeX shows, by index, as a key. */
  open: string;
  deco: DecorationSet;
}

const setFocused = StateEffect.define<boolean>();
const CODE = new Set(["InlineCode", "FencedCode", "CodeBlock"]);

/** Every closed maths span the tree holds outside code, chips and links. */
function spansIn(state: EditorState): MathSpan[] {
  const out: MathSpan[] = [];
  const blocks = blocksOf(state);
  const taken: { from: number; to: number }[] = chipsOf(state);
  for (const it = state.field(linkField).iter(); it.value; it.next()) taken.push({ from: it.from, to: it.to });
  syntaxTree(state).iterate({
    enter(node) {
      if (CODE.has(node.name)) return false;
      if (node.name !== "InlineMath" && node.name !== "BlockMath") return undefined;
      const ctx = mathContextOf(node.node);
      const { from, to } = node;
      if (!ctx || overlapsBlock(blocks, from, to) || taken.some((r) => r.from < to && r.to > from)) return false;
      const display = node.name === "BlockMath";
      const block = display && ownsLines(state, node);
      const oneLine = state.doc.lineAt(from).number === state.doc.lineAt(to).number;
      out.push({ from, to, texFrom: ctx.from, texTo: ctx.to, display, block, drawn: !display || block || oneLine });
      return false;
    },
  });
  return out;
}

/** Where a span's selection test reaches: a block's whole lines. */
function reach(state: EditorState, s: MathSpan): [number, number] {
  return s.block ? [s.from, state.doc.lineAt(s.to).to] : [s.from, s.to];
}

/** The spans the selection touches, edges included, while the box has focus. */
function openOf(state: EditorState, spans: readonly MathSpan[], focused: boolean): string {
  if (!focused) return "";
  const open: number[] = [];
  spans.forEach((s, i) => {
    const [lo, hi] = reach(state, s);
    if (state.selection.ranges.some((r) => r.from <= hi && r.to >= lo)) open.push(i);
  });
  return open.join(",");
}

function draw(state: EditorState, spans: readonly MathSpan[], open: string): DecorationSet {
  const shown = new Set(open ? open.split(",").map(Number) : []);
  const out: Range<Decoration>[] = [];
  spans.forEach((s, i) => {
    if (!s.drawn || shown.has(i)) return;
    const tex = state.sliceDoc(s.texFrom, s.texTo);
    // A press goes into the TeX: past the opening `$`, or onto a block's
    // first line past a bare `$$`.
    const nl = tex.indexOf("\n");
    const caret = s.texFrom - s.from + (nl >= 0 && tex.slice(0, nl).trim() === "" ? nl + 1 : 0);
    const widget = new MathWidget(tex.trim(), s.display, caret, s.block);
    out.push(
      s.block
        ? Decoration.replace({ widget, block: true }).range(s.from, state.doc.lineAt(s.to).to)
        : Decoration.replace({ widget }).range(s.from, s.to),
    );
  });
  return Decoration.set(out, true);
}

const mathsField = StateField.define<Maths>({
  create(state) {
    const spans = spansIn(state);
    return { spans, focused: false, open: "", deco: draw(state, spans, "") };
  },
  update(value, tr) {
    let focused = value.focused;
    for (const e of tr.effects) if (e.is(setFocused)) focused = e.value;
    const settled = tr.effects.some((e) => e.is(mathsSettled));
    const reread =
      tr.docChanged ||
      syntaxTree(tr.state) !== syntaxTree(tr.startState) ||
      tr.state.field(chipField) !== tr.startState.field(chipField) ||
      tr.state.field(linkField) !== tr.startState.field(linkField);
    if (!reread && !settled && !tr.selection && focused === value.focused) return value;
    const spans = reread ? spansIn(tr.state) : value.spans;
    const open = openOf(tr.state, spans, focused);
    if (!reread && !settled && open === value.open) return focused === value.focused ? value : { ...value, focused };
    return { spans, focused, open, deco: draw(tr.state, spans, open) };
  },
  provide: (f) => EditorView.decorations.from(f, (v) => v.deco),
});

/** The maths spans, in order. */
export const mathsOf = (state: EditorState): readonly MathSpan[] => state.field(mathsField).spans;

/** The `$$` block whose lines between its delimiter lines hold `pos`. */
export function mathBlockAt(state: EditorState, pos: number): MathSpan | null {
  const line = state.doc.lineAt(pos).number;
  return mathsOf(state).find((s) => s.display && line > state.doc.lineAt(s.from).number && line < state.doc.lineAt(s.to).number) ?? null;
}

/** Whether the selection is wholly between one `$$` block's delimiter lines. */
export function selectionInMathBlock(state: EditorState): boolean {
  const { from, to } = state.selection.main;
  const block = mathBlockAt(state, from);
  return !!block && block === mathBlockAt(state, to);
}

/** The box's own focus, not the window's (`hasFocus`): maths keeps showing
 *  its TeX while the student is in another app. */
function focusChanged(view: EditorView, focused: boolean) {
  if (view.state.field(mathsField).focused !== focused) view.dispatch({ effects: setFocused.of(focused) });
  return false;
}

/** Live maths, its engine watched so a pending rendering redraws once it loads. */
export const composerMaths = [
  mathsField,
  mathsWatcher,
  EditorView.domEventHandlers({ focus: (_e, view) => focusChanged(view, true), blur: (_e, view) => focusChanged(view, false) }),
  EditorView.theme(mathTheme),
];
