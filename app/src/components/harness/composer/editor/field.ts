import { Compartment, Prec, type Extension } from "@codemirror/state";
import { ViewPlugin, tooltips, type EditorView } from "@codemirror/view";

import {
  activeMathField,
  fieldEdgeLines,
  fieldHistory,
  fieldKeys,
  fieldOpensOn,
  floatingFieldLists,
  mathField,
  type VisualField,
} from "@/components/documents/editor/math/field/mathField";
import { mathsSettled } from "@/components/documents/editor/live-preview/widgets/math";
import { pairsAtLineStart } from "@/components/documents/editor/math/mathContext";
import { isStashKey } from "@/components/harness/composer/useComposerStash";
import type { BoxKey } from "@/components/harness/mentions/types";
import { mathsReady, onMathsReady } from "@/lib/maths";
import type { EditorCtx } from "./ctx";
import { fieldParts, loadFieldParts } from "./fieldLoad";
import { pairToBlock, priceInPair } from "./mathKeys";
import { mathFree } from "./maths";

/**
 * The note's visual maths field in the composer: the maths the caret is in
 * is edited there, as in a note (`math/field/mathField`, `rustField`, its
 * toolbox `math/tools/mathTools`), and drawn by `maths.ts`. The field's own
 * code and the toolbox arrive once the engine is up (`fieldLoad.ts`); the
 * box then redraws and takes the toolbox. What differs is the composer's:
 * maths over a chip, a link or code stays text (`fieldOpensOn`); an empty
 * pair is `$$` at a line's start too (`pairsAtLineStart`); ⌘Z steps the
 * box's own history (`fieldHistory`); the field's lists float out of the
 * short box (`floatingFieldLists`) and the toolbox hangs outside it; leaving
 * a block past the box's first or last line makes a line there
 * (`fieldEdgeLines`); and in the field, ahead of its keys, ⌘↩ sends, ⌘S
 * stays the box's, and in an empty pair a `$` makes a block and a digit a
 * price, as they do typed in text.
 */

const toolbox = new Compartment();

/** Loads the field's code once the engine is up, then redraws the box (a
 *  caret already in maths opens its field) with the toolbox in. */
const fieldLoader = ViewPlugin.fromClass(
  class {
    readonly off: () => void;
    dead = false;
    constructor(view: EditorView) {
      const load = () => {
        if (fieldParts() || !mathsReady()) return;
        loadFieldParts().then(
          (parts) => {
            if (!this.dead) view.dispatch({ effects: [toolbox.reconfigure(parts.toolbox), mathsSettled.of(null)] });
          },
          () => {},
        );
      };
      load();
      this.off = onMathsReady(load);
    }
    destroy() {
      this.dead = true;
      this.off();
    }
  },
);

/** A `\command` still being typed in the box's field goes in as typed, so
 *  the text holds all the field shows; true when the text changed. */
export function settleField(view: EditorView): boolean {
  return activeMathField(view)?.commitPending() ?? false;
}

/** ⌘↩ as the composer's chain takes it, from inside maths, where Return
 *  does not send: its own `preventDefault`, since it may arrive after the
 *  key's event is over. */
function sendKey(e: KeyboardEvent): BoxKey {
  let prevented = false;
  return {
    inCode: true,
    key: e.key,
    shiftKey: e.shiftKey,
    metaKey: e.metaKey,
    ctrlKey: e.ctrlKey,
    altKey: e.altKey,
    repeat: e.repeat,
    nativeEvent: e,
    get defaultPrevented() {
      return prevented;
    },
    preventDefault: () => {
      prevented = true;
    },
    stopPropagation: () => {},
  };
}

/** The composer's keys in the field, ahead of the toolbox's and the
 *  field's own. */
function fieldKey(ctx: EditorCtx) {
  return (view: EditorView, e: KeyboardEvent, field: VisualField): boolean => {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Enter" && mod && !e.altKey) {
      // A command still pending goes in first; the caller's draft then
      // hears of it before the send reads it.
      if (settleField(view)) window.setTimeout(() => ctx.props.onKeyDown?.(sendKey(e)), 0);
      else ctx.props.onKeyDown?.(sendKey(e));
      return true;
    }
    // ⌘S, the stash's, stays the box's (as its chain stops it there), never
    // a note's in another pane; the field keeps the chain's keys.
    if (isStashKey(e)) return true;
    if (mod || e.altKey || field.display || field.mode() !== "math" || !field.isEmpty()) return false;
    if (e.key === "$") return pairToBlock(view);
    if (/^[0-9]$/.test(e.key) && priceInPair(view, e.key)) {
      view.focus();
      return true;
    }
    return false;
  };
}

/** Where the toolbox hangs: outside the box, since the pane around it may
 *  clip it (the lecture dock's does); in the dialog the box is in, whose
 *  outside a press would close it, else on the page. */
function tooltipParent(host: HTMLElement): HTMLElement {
  return host.closest<HTMLElement>('[role="dialog"]') ?? host.ownerDocument.body;
}

/** The field and its toolbox in the box mounted in `host`, `ctx` for its
 *  keys and history. */
export function composerField(ctx: EditorCtx, host: HTMLElement): Extension {
  return [
    tooltips({ parent: tooltipParent(host) }),
    mathField(),
    toolbox.of(fieldParts()?.toolbox ?? []),
    fieldLoader,
    pairsAtLineStart.of(true),
    fieldOpensOn.of((state, math) => fieldParts() != null && mathFree(state, math.start, math.end)),
    Prec.high(fieldKeys.of(fieldKey(ctx))),
    fieldHistory.of((view, redo) => ctx.history?.step(view, redo)),
    floatingFieldLists.of(true),
    fieldEdgeLines.of(true),
  ];
}
