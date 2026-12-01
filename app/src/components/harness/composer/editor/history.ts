import { isolateHistory } from "@codemirror/commands";
import { Annotation, Transaction, type EditorState } from "@codemirror/state";
import type { EditorView, ViewUpdate } from "@codemirror/view";

import { minimalChange } from "@/components/documents/editor/math/field/mathFieldEdits";
import { chipsOf, sameChips, setChips, type ChipAt } from "./chips";
import { linkScan } from "./links";

/**
 * The composer's undo history: whole snapshots of its short text and its
 * chips, so an undo puts a deleted chip back as a chip. Typing coalesces into
 * one step while keys come within `COALESCE_MS` of each other and next to
 * each other, until a space or line break or a chip's change starts the next;
 * any other edit is a step of its own. The maths field's writes are typing;
 * a write it isolates (a shortcut's expansion, a matrix edit) is a step of
 * its own, and its tidying (`addToHistory` false) is no step. A step back
 * writes only what differs, so an open field keeps its maths and caret. At
 * most `LIMIT` steps are kept. CodeMirror's history is not used: it trims
 * lazily (100 to 120 steps) and would undo text without its chips.
 */

const LIMIT = 100;
const COALESCE_MS = 600;

interface Snapshot {
  text: string;
  chips: ChipAt[];
  caret: number;
}

/** A change this history made, or one it must not record. */
export const unrecorded = Annotation.define<boolean>();

const snap = (state: EditorState): Snapshot => ({ text: state.doc.toString(), chips: chipsOf(state), caret: state.selection.main.head });

export class ComposerHistory {
  private past: Snapshot[] = [];
  private future: Snapshot[] = [];
  private present: Snapshot;
  private lastAt = 0;
  private lastKind: "type" | "other" = "other";

  constructor(state: EditorState) {
    this.present = snap(state);
  }

  /** Forget every step; the box as it stands is where undo stops. */
  reset(state: EditorState) {
    this.past = [];
    this.future = [];
    this.present = snap(state);
    this.lastKind = "other";
    this.lastAt = 0;
  }

  /** Records what an update changed. */
  observe(update: ViewUpdate) {
    const next = snap(update.state);
    const recorded = update.transactions.filter((tr) => tr.docChanged && !skipped(tr));
    if (!recorded.length) {
      if (update.transactions.some(skipped)) this.present = next;
      else if (next.text === this.present.text) this.present.caret = next.caret;
      return;
    }
    if (next.text === this.present.text && sameChips(next.chips, this.present.chips)) {
      this.present.caret = next.caret;
      return;
    }
    const last = recorded[recorded.length - 1];
    const isolated = recorded.some((tr) => tr.annotation(isolateHistory) != null);
    const kind = last.isUserEvent("input.type") && !isolated ? "type" : "other";
    const now = Date.now();
    const coalesce =
      kind === "type" &&
      this.lastKind === "type" &&
      now - this.lastAt < COALESCE_MS &&
      next.chips.length === this.present.chips.length &&
      !/\s/.test(inserted(last)) &&
      Math.abs(next.caret - this.present.caret) <= 2;
    if (!coalesce) {
      this.past.push(this.present);
      if (this.past.length > LIMIT) this.past.shift();
      this.lastKind = kind;
    }
    this.present = next;
    this.future = [];
    this.lastAt = now;
  }

  /** One step back (or forward); false when there was none. */
  step(view: EditorView, redo: boolean): boolean {
    const from = redo ? this.future : this.past;
    const to = redo ? this.past : this.future;
    const target = from.pop();
    if (!target) return false;
    to.push(this.present);
    if (to.length > LIMIT) to.shift();
    this.present = target;
    this.lastKind = "other";
    this.lastAt = 0;
    view.dispatch({
      changes: minimalChange(view.state.doc.toString(), target.text, 0) ?? [],
      effects: setChips.of(target.chips),
      selection: { anchor: target.caret },
      annotations: [unrecorded.of(true), linkScan.of("all")],
      scrollIntoView: true,
    });
    return true;
  }
}

/** A change no step records: the history's own, or one kept out of it. */
const skipped = (tr: Transaction) => !!tr.annotation(unrecorded) || tr.annotation(Transaction.addToHistory) === false;

function inserted(tr: Transaction): string {
  let text = "";
  tr.changes.iterChanges((_fa, _ta, _fb, _tb, ins) => {
    text += ins.toString();
  });
  return text;
}
