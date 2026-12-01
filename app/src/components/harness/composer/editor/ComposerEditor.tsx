import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type CSSProperties, type Ref } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, placeholder as placeholderText } from "@codemirror/view";

import type { AnchorAt, BoxKey, MentionInputHandle } from "@/components/harness/mentions/types";
import { toChunks } from "@/components/harness/mentions/chunks";
import { readCode } from "@/lib/harness/codeDraft";
import { onEdit as registerEditHandler } from "@/lib/menu/editRouting";
import { cn } from "@/lib/utils";
import { chipField, layout, setChips } from "./chips";
import { report, type EditorCtx } from "./ctx";
import { mentionHandle, plainHandle } from "./handle";
import { ComposerHistory, unrecorded } from "./history";
import { composerKeys } from "./keys";
import { links } from "./links";
import { composerTheme } from "./theme";

export interface ComposerEditorProps {
  ref?: Ref<MentionInputHandle>;
  placeholder: string;
  /** The field's accessible name. */
  label?: string;
  /** A plain field (a code box, a written answer's box): no chips, menus or
   *  cards, and a draft that is exactly one fence is edited as its code. */
  plain?: boolean;
  /** The mention box's text, read once at mount (callers key the editor). */
  initialText?: string;
  /** A plain field's draft. A value the field did not report replaces what
   *  it holds, outside the undo history (the Text / Code switch). */
  draft?: string;
  /** The installed skills' names: a `/name` in loaded text becomes a chip only
   *  if it is here. Null while the catalogue loads; once it lands, a box not
   *  yet edited draws its chips. */
  skills?: ReadonlySet<string> | null;
  /** What three backticks and Return open a plain field's code in when none
   *  is typed. */
  language?: string;
  autoFocus?: boolean;
  /** The hint stays on one line, cut with an ellipsis (a compact composer at rest). */
  oneLinePlaceholder?: boolean;
  /** A taller cap than the dock's 160px, in layout px; `fill` opens at it,
   *  `min` (when not filling) holds the box at least that tall. A plain field
   *  without it grows with no cap of its own. */
  tall?: { max: number; fill: boolean; min?: number };
  /** Every edit and caret move. `masked` is `text` with each picked skill's
   *  characters masked, for finding a `/` trigger without matching a chip;
   *  `anchor` measures where the menu hangs. */
  onEdit: (text: string, caret: number, masked: string, skills: string[], anchor: AnchorAt) => void;
  /** Pasted pictures, PDFs and text files; the caller writes them and puts
   *  their chips back through `insertAttachments`. */
  onFiles?: (files: File[]) => void;
  /** Offered a plain-text paste first; true means it was taken (as a card). */
  onPasteText?: (text: string) => boolean;
  /** Runs first; anything not `preventDefault`ed falls through to the editing keys. */
  onKeyDown?: (e: BoxKey) => void;
  onBlur?: () => void;
  onFocus?: () => void;
  /** A plain field refused a file: a code box takes pictures only. */
  onRefused?: () => void;
}

const placeholders = new Compartment();
const attrs = new Compartment();

function contentAttrs(props: ComposerEditorProps, code: boolean) {
  return EditorView.contentAttributes.of({
    "aria-label": props.label ?? "Message",
    "aria-placeholder": props.placeholder,
    spellcheck: code ? "false" : "true",
    autocorrect: code ? "off" : "on",
    autocapitalize: code ? "off" : "sentences",
  });
}

function editorAttrs(props: ComposerEditorProps, code: boolean) {
  return EditorView.editorAttributes.of({
    class: cn(code && "cm-composer-code", props.oneLinePlaceholder && "cm-composer-one-line"),
  });
}

/** The doc a plain field's draft shows: a code box's code, else the draft. */
const plainDoc = (draft: string) => readCode(draft)?.code ?? draft;

/**
 * The composer's editor: one CodeMirror view behind `MentionInputHandle`.
 * The mention box holds the message text itself, its mentions, attachments
 * and picked skills drawn as atomic chips (`chips.ts`) and its links as links
 * (`links.ts`); `onKeyDown` (the composer's key chain) runs before any key of
 * its own, never during an IME composition. A plain field is the tutor's code
 * box and a written answer's boxes: text, or code when its draft is one fence,
 * where Return keeps the indent and Tab indents (Esc then Tab leaves).
 */
export function ComposerEditor(props: ComposerEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const ctx = useRef<EditorCtx>({
    view: null,
    props,
    history: null,
    plain: { draft: props.draft ?? "", code: readCode(props.draft ?? "") },
    touched: false,
  }).current;
  ctx.props = props;
  const code = props.plain ? readCode(props.draft ?? "") != null : false;

  useLayoutEffect(() => {
    const parent = host.current;
    if (!parent) return;
    const p = ctx.props;
    const chunks = p.plain ? [] : toChunks(p.initialText ?? "", p.skills ?? undefined);
    const start = p.plain ? { text: plainDoc(ctx.plain.draft), chips: [] } : layout(chunks);
    const created = EditorState.create({
      doc: start.text,
      selection: { anchor: start.text.length },
      extensions: [
        chipField,
        links,
        EditorView.lineWrapping,
        composerTheme,
        placeholders.of(placeholderText(p.placeholder)),
        attrs.of([contentAttrs(p, ctx.plain.code != null), editorAttrs(p, ctx.plain.code != null)]),
        composerKeys(ctx),
        EditorView.updateListener.of((update) => {
          const chipsMoved = update.startState.field(chipField) !== update.state.field(chipField);
          if (!update.docChanged && !update.selectionSet && !chipsMoved) return;
          if (update.docChanged && update.transactions.some((tr) => !tr.annotation(unrecorded))) ctx.touched = true;
          ctx.history?.observe(update);
          report(ctx, update.view);
        }),
      ],
    });
    const state = created.update({ effects: setChips.of(start.chips), annotations: unrecorded.of(true) }).state;
    parent.replaceChildren();
    const view = new EditorView({ state, parent });
    ctx.view = view;
    ctx.history = new ComposerHistory(view.state);
    // The Edit menu's Undo and Redo step this box's history while it has focus.
    const offEdit = registerEditHandler((redo) => {
      if (!view.hasFocus) return false;
      ctx.history?.step(view, redo);
      return true;
    });
    return () => {
      offEdit();
      view.destroy();
      ctx.view = null;
    };
    // The view lives as long as the component; the rest is read from `ctx`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mount-time focus only, and never in a page that is not showing.
  useLayoutEffect(() => {
    const view = ctx.view;
    if (!props.autoFocus || !view || view.dom.getClientRects().length === 0) return;
    view.focus();
    view.dispatch({ selection: { anchor: view.state.doc.length }, scrollIntoView: true });
  }, [props.autoFocus, ctx]);

  useEffect(() => {
    ctx.view?.dispatch({ effects: placeholders.reconfigure(placeholderText(props.placeholder)) });
  }, [props.placeholder, ctx]);

  useEffect(() => {
    ctx.view?.dispatch({ effects: attrs.reconfigure([contentAttrs(props, code), editorAttrs(props, code)]) });
    // Only what the attributes are made of.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.label, props.placeholder, props.oneLinePlaceholder, code, ctx]);

  // The catalogue landed after mount: chip the loaded text's skills, unless
  // the student has already typed. The caret and focus stay as they are.
  const skills = props.skills;
  useEffect(() => {
    const view = ctx.view;
    const initial = ctx.props.initialText;
    if (!view || ctx.props.plain || !skills?.size || ctx.touched || !initial?.includes("/")) return;
    const next = layout(toChunks(initial, skills));
    if (next.text !== view.state.doc.toString()) return;
    view.dispatch({ effects: setChips.of(next.chips), annotations: unrecorded.of(true) });
  }, [skills, ctx]);

  // A plain field's draft changed from outside: show it.
  const draft = props.draft;
  useLayoutEffect(() => {
    const view = ctx.view;
    if (!view || !ctx.props.plain || draft == null || draft === ctx.plain.draft) return;
    ctx.plain = { draft, code: readCode(draft) };
    const doc = plainDoc(draft);
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: doc },
      selection: { anchor: doc.length },
      annotations: unrecorded.of(true),
    });
  }, [draft, ctx]);

  useImperativeHandle(props.ref, () => (ctx.props.plain ? plainHandle(ctx) : mentionHandle(ctx)), [ctx]);

  const tall = props.tall;
  const style = {
    "--composer-max": tall ? `${tall.max}px` : props.plain ? "none" : undefined,
    "--composer-min": tall ? `${tall.fill ? tall.max : (tall.min ?? 16)}px` : undefined,
  } as CSSProperties;
  return (
    <div
      ref={host}
      data-composer-editor={props.plain ? "plain" : "mentions"}
      data-placeholder={props.placeholder}
      data-one-line={props.oneLinePlaceholder || undefined}
      // A plain field fills its row; as code it is a box of its own.
      className={cn("min-w-0", props.plain && "flex-[1_0_auto]", code && "rounded-lg border border-border-subtle bg-surface px-2.5 py-2")}
      style={style}
      onBlur={props.onBlur}
      onFocus={props.onFocus}
    />
  );
}
