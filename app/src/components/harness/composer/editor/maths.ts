import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Range, StateField } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";

import { focusedField, liveFocused, setFocused } from "@/components/documents/editor/core/liveFocus";
import { MathWidget, mathsSettled, mathsWatcher } from "@/components/documents/editor/live-preview/widgets/math";
import { activeMathField, touchedMath, visualMath, type ActiveMath } from "@/components/documents/editor/math/field/mathField";
import { mathContextOf, ownsLines } from "@/components/documents/editor/math/mathContext";
import { math as mathTheme } from "@/components/documents/editor/theme/math";
import { blocksOf, overlapsBlock } from "./blocks";
import { chipField, chipsOf } from "./chips";
import { fieldAvailable, fieldParts } from "./fieldLoad";
import { linkField } from "./links";

/**
 * The message's maths: each closed `$…$` and `$$…$$` the grammar finds
 * (`DollarMathSyntax` in `syntax.ts`, pandoc's rule, so "$5 and $10" is
 * text) drawn by the note's `MathWidget` through the maths engine, a `$$`
 * block on lines of its own as a block. The maths the caret is in is edited
 * in the note's visual field (`fieldDecoration`, set up by `field.ts`) once
 * the engine has loaded and the field reads it; any other maths the
 * selection touches while the box has focus shows its TeX as typed. Maths
 * over a chip, a link or a code block is left as text. Until the engine
 * loads, a rendering is its source, muted; TeX that does not render is its
 * source in the error colour. A StateField, since a block changes line
 * heights; it re-reads the tree only when the doc or the tree changes, and
 * a caret move redraws only when what shows changes.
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
  /** The maths the visual field is open on. */
  visual: ActiveMath | null;
  deco: DecorationSet;
  /** The renderings alone, atomic once the field can open. */
  atoms: DecorationSet;
}

const CODE = new Set(["InlineCode", "FencedCode", "CodeBlock"]);

/** Whether maths over `from`–`to` is the message's maths: it takes in no
 *  code block, chip or link. */
export function mathFree(state: EditorState, from: number, to: number): boolean {
  if (overlapsBlock(blocksOf(state), from, to) || chipsOf(state).some((r) => r.from < to && r.to > from)) return false;
  for (const it = state.field(linkField).iter(); it.value; it.next()) if (it.from < to && it.to > from) return false;
  return true;
}

/** Every closed maths span the tree holds outside code, chips and links. */
function spansIn(state: EditorState): MathSpan[] {
  const out: MathSpan[] = [];
  syntaxTree(state).iterate({
    enter(node) {
      if (CODE.has(node.name)) return false;
      if (node.name !== "InlineMath" && node.name !== "BlockMath") return undefined;
      const ctx = mathContextOf(node.node);
      const { from, to } = node;
      if (!ctx || !mathFree(state, from, to)) return false;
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

/** The spans whose TeX shows: those the selection touches, edges included,
 *  while the box has focus, unless the field can take them (`touchedMath`),
 *  which stay drawn until the field opens on them. */
function openOf(state: EditorState, spans: readonly MathSpan[], focused: boolean): string {
  if (!focused) return "";
  const open: number[] = [];
  spans.forEach((s, i) => {
    const [lo, hi] = reach(state, s);
    if (!state.selection.ranges.some((r) => r.from <= hi && r.to >= lo)) return;
    if (s.drawn && fieldAvailable(state) && touchedMath(state, s.from, s.texFrom, s.texTo, s.display) === "render") return;
    open.push(i);
  });
  return open.join(",");
}

function draw(state: EditorState, spans: readonly MathSpan[], open: string, visual: ActiveMath | null) {
  const shown = new Set(open ? open.split(",").map(Number) : []);
  const out: Range<Decoration>[] = [];
  const atoms: Range<Decoration>[] = [];
  const parts = fieldParts();
  if (visual && parts) out.push(parts.fieldDecoration(state, visual));
  spans.forEach((s, i) => {
    if (!s.drawn || shown.has(i) || (parts && s.from === visual?.start)) return;
    const tex = state.sliceDoc(s.texFrom, s.texTo);
    // A press goes into the TeX: past the opening `$`, or onto a block's
    // first line past a bare `$$`.
    const nl = tex.indexOf("\n");
    const caret = s.texFrom - s.from + (nl >= 0 && tex.slice(0, nl).trim() === "" ? nl + 1 : 0);
    const widget = new MathWidget(tex.trim(), s.display, caret, s.block);
    const range = s.block
      ? Decoration.replace({ widget, block: true }).range(s.from, state.doc.lineAt(s.to).to)
      : Decoration.replace({ widget }).range(s.from, s.to);
    out.push(range);
    atoms.push(range);
  });
  return { deco: Decoration.set(out, true), atoms: Decoration.set(atoms, true) };
}

const mathsField = StateField.define<Maths>({
  create(state) {
    const spans = spansIn(state);
    return { spans, focused: false, open: "", visual: null, ...draw(state, spans, "", null) };
  },
  update(value, tr) {
    const focused = liveFocused(tr.state);
    const visual = visualMath(tr.state);
    const settled = tr.effects.some((e) => e.is(mathsSettled));
    const reread =
      tr.docChanged ||
      syntaxTree(tr.state) !== syntaxTree(tr.startState) ||
      tr.state.field(chipField) !== tr.startState.field(chipField) ||
      tr.state.field(linkField) !== tr.startState.field(linkField);
    const same = focused === value.focused && visual === value.visual;
    if (!reread && !settled && !tr.selection && same) return value;
    const spans = reread ? spansIn(tr.state) : value.spans;
    const open = openOf(tr.state, spans, focused);
    if (!reread && !settled && open === value.open && visual === value.visual) return same ? value : { ...value, focused };
    return { spans, focused, open, visual, ...draw(tr.state, spans, open, visual) };
  },
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.deco),
    // As in a note: a selection covers a rendering whole, and the caret
    // rests only at its edges, where the field opens.
    EditorView.atomicRanges.of((view) => (fieldAvailable(view.state) ? view.state.field(f).atoms : Decoration.none)),
  ],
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

/** Whether a field's input in this box holds focus. */
export function fieldFocusedIn(view: EditorView): boolean {
  const active = view.dom.ownerDocument.activeElement;
  return !!active && active.classList.contains("cm-math-view-input") && view.dom.contains(active);
}

/** The box's own focus, not the window's (`hasFocus`), with focus in a
 *  field's input counting as the box's: maths keeps showing as it was while
 *  the student is in another app. Focus leaving a field for outside the box
 *  is the field's to say (`RustFieldController.focusLeft`). */
function focusChanged(view: EditorView, e: FocusEvent, focused: boolean) {
  const into = e.relatedTarget;
  const stays = !focused && into instanceof HTMLElement && into.classList.contains("cm-math-view-input") && view.dom.contains(into);
  const next = focused || stays;
  if (liveFocused(view.state) !== next) view.dispatch({ effects: setFocused.of(next) });
  // The text focused (`focusTextBox`, a press) with the caret still in the
  // open field's maths: the field takes the keys, or they would type into
  // the TeX under it.
  if (focused) queueMicrotask(() => fieldInput(view)?.focus({ preventScroll: true }));
  return false;
}

/** The open field's input, while the box shows and its text has focus. */
function fieldInput(view: EditorView): HTMLElement | null {
  if (!view.hasFocus || !activeMathField(view) || view.dom.getClientRects().length === 0) return null;
  return activeMathField(view)!.dom.querySelector<HTMLElement>(".cm-math-view-input");
}

/** Live maths, its engine watched so a pending rendering redraws once it loads. */
export const composerMaths = [
  focusedField,
  mathsField,
  mathsWatcher,
  EditorView.domEventHandlers({ focus: (e, view) => focusChanged(view, e, true), blur: (e, view) => focusChanged(view, e, false) }),
  EditorView.theme(mathTheme),
];
