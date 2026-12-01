// @refresh reset
// A hot reload remounts the box. Without it React (StrictMode) keeps the
// mount effect's view across a Fast Refresh, and its old extensions with it.
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type CSSProperties, type FocusEvent, type Ref } from "react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, placeholder as placeholderText } from "@codemirror/view";

import type { AnchorAt, BoxKey, MentionInputHandle } from "@/components/harness/mentions/types";
import { toChunks } from "@/components/harness/mentions/chunks";
import { activeMathField } from "@/components/documents/editor/math/field/mathField";
import { attachableFiles } from "@/lib/harness/attachments";
import { onEdit as registerEditHandler } from "@/lib/menu/editRouting";
import { cn } from "@/lib/utils";
import { blockField, blocksOf, newBlockLanguage } from "./blocks";
import { chipField, chipsOf, layout, sameChips, setChips } from "./chips";
import { endOffset, quiet, report, type EditorCtx } from "./ctx";
import { composerField, settleField } from "./field";
import { composerHandle } from "./handle";
import { ComposerHistory, unrecorded } from "./history";
import { composerKeys } from "./keys";
import { links } from "./links";
import { composerMaths, fieldFocusedIn } from "./maths";
import { composerSyntax } from "./syntax";
import { composerTheme } from "./theme";

export interface ComposerEditorProps {
  ref?: Ref<MentionInputHandle>;
  placeholder: string;
  /** The field's accessible name. */
  label?: string;
  /** The box's text, read once at mount (callers key the editor). */
  initialText?: string;
  /** The box's text where the caller owns it (a written answer's part). A
   *  value the box did not report replaces what it holds, outside the undo
   *  history. */
  draft?: string;
  /** The installed skills' names: a `/name` in loaded text becomes a chip only
   *  if it is here. Null while the catalogue loads; once it lands, a box not
   *  yet edited draws its chips. */
  skills?: ReadonlySet<string> | null;
  /** The tag a block opens with when three backticks are typed. */
  language?: string;
  autoFocus?: boolean;
  /** The hint stays on one line, cut with an ellipsis (a compact composer at rest). */
  oneLinePlaceholder?: boolean;
  /** A taller cap than the dock's 160px, in layout px; `fill` opens at it,
   *  `min` (when not filling) holds the box at least that tall. */
  tall?: { max: number; fill: boolean; min?: number };
  /** Every edit and caret move. `masked` is `text` with each picked skill's
   *  characters and all code and maths masked, for finding a trigger;
   *  `anchor` measures where the menu hangs; `inCode`: the caret is in a
   *  code block, between a `$$` block's delimiter lines or in a block's
   *  maths field. */
  onEdit: (text: string, caret: number, masked: string, skills: string[], anchor: AnchorAt, inCode: boolean) => void;
  /** A code block's language picked in its header. */
  onLanguage?: (tag: string) => void;
  /** Pasted pictures, PDFs and text files; the caller writes them and puts
   *  their chips back through `insertAttachments`. */
  onFiles?: (files: File[]) => void;
  /** Offered a plain-text paste first; true means it was taken (as a card). */
  onPasteText?: (text: string) => boolean;
  /** Runs first, after a code block's own keys; anything not
   *  `preventDefault`ed falls through to the editing keys. */
  onKeyDown?: (e: BoxKey) => void;
  onBlur?: () => void;
  onFocus?: () => void;
  /** The host's own classes: its size in the caller's layout. */
  className?: string;
}

const placeholders = new Compartment();
const attrs = new Compartment();

function contentAttrs(props: ComposerEditorProps) {
  return [
    EditorView.contentAttributes.of({ "aria-label": props.label ?? "Message", "aria-placeholder": props.placeholder }),
    EditorView.editorAttributes.of({ class: cn(props.oneLinePlaceholder && "cm-composer-one-line") }),
  ];
}

/**
 * The composer's editor: one CodeMirror view behind `MentionInputHandle`,
 * holding the message text itself. Its mentions, attachments and picked
 * skills are atomic chips (`chips.ts`), its links are drawn as links
 * (`links.ts`) and each closed backtick fence is a code block with a language
 * header, coloured by its grammar (`blocks.ts`, `syntax.ts`); its `$…$` and
 * `$$…$$` maths renders (`maths.ts`) and the maths the caret is in is edited
 * in the note's visual field (`field.ts`). A code block's keys come first
 * (`codeKeys.ts`), then a maths block's (`mathKeys.ts`), then `onKeyDown`
 * (the composer's key chain), never during an IME composition; in the
 * field, its own keys and ⌘↩.
 */
export function ComposerEditor(props: ComposerEditorProps) {
  const host = useRef<HTMLDivElement>(null);
  const ctx = useRef<EditorCtx>({ view: null, props, history: null, draft: props.draft ?? "", touched: false }).current;
  ctx.props = props;

  useLayoutEffect(() => {
    const parent = host.current;
    if (!parent) return;
    const p = ctx.props;
    const start = layout(toChunks(p.draft ?? p.initialText ?? "", p.skills ?? undefined));
    const created = EditorState.create({
      doc: start.text,
      selection: { anchor: endOffset(start.text) },
      extensions: [
        blockField,
        newBlockLanguage.of(() => ctx.props.language ?? ""),
        chipField,
        links,
        composerMaths,
        composerField(ctx, parent),
        composerSyntax,
        EditorView.lineWrapping,
        composerTheme,
        placeholders.of(placeholderText(p.placeholder)),
        attrs.of(contentAttrs(p)),
        composerKeys(ctx),
        EditorView.updateListener.of((update) => {
          const picked = update.transactions.find((tr) => tr.isUserEvent("input.language"));
          if (picked) {
            const block = blocksOf(update.state).find((b) => b.from <= update.state.selection.main.head && update.state.selection.main.head <= b.to);
            if (block) ctx.props.onLanguage?.(block.info.trim());
          }
          const chipsMoved = update.startState.field(chipField) !== update.state.field(chipField);
          if (!update.docChanged && !update.selectionSet && !chipsMoved) return;
          if (update.docChanged && update.transactions.some((tr) => !tr.annotation(unrecorded))) ctx.touched = true;
          ctx.history?.observe(update);
          // What the box did on its own (chips drawn late) is no edit to report,
          // so it never opens a menu; and a caller who owns the draft hears
          // only of changes to it.
          if (update.transactions.every((tr) => tr.annotation(quiet))) return;
          if (ctx.props.draft != null && !update.docChanged) return;
          report(ctx, update.view);
        }),
      ],
    });
    const state = created.update({ effects: setChips.of(start.chips), annotations: unrecorded.of(true) }).state;
    parent.replaceChildren();
    const view = new EditorView({ state, parent });
    ctx.view = view;
    ctx.history = new ComposerHistory(view.state);
    // The Edit menu's Undo and Redo step this box's history while it, or
    // its maths field, has focus; not while a `\command` is being typed, as
    // the field's own ⌘Z waits then.
    const offEdit = registerEditHandler((redo) => {
      if (!view.hasFocus && !fieldFocusedIn(view)) return false;
      if (activeMathField(view)?.mode() !== "command") ctx.history?.step(view, redo);
      return true;
    });
    // A press anywhere but the field (Send, the + menu, another chat) finds
    // its `\command` in the text, never lost with the field.
    const pressed = (e: PointerEvent) => {
      const field = activeMathField(view);
      if (field && !(e.target instanceof Node && field.dom.contains(e.target))) field.commitPending();
    };
    document.addEventListener("pointerdown", pressed, true);
    // Files pasted in the field are attachments, as pasted in the text.
    const pastedFiles = (e: ClipboardEvent) => {
      const files = ctx.props.onFiles && e.clipboardData ? attachableFiles(e.clipboardData.files) : [];
      if (!files.length || !fieldFocusedIn(view)) return;
      e.preventDefault();
      e.stopPropagation();
      ctx.props.onFiles?.(files);
    };
    parent.addEventListener("paste", pastedFiles, true);
    return () => {
      settleField(view);
      offEdit();
      document.removeEventListener("pointerdown", pressed, true);
      parent.removeEventListener("paste", pastedFiles, true);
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
    // The caret was put at the end at mount; only the scroll follows it.
    view.focus();
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head), annotations: quiet.of(true) });
  }, [props.autoFocus, ctx]);

  useEffect(() => {
    ctx.view?.dispatch({ effects: placeholders.reconfigure(placeholderText(props.placeholder)) });
  }, [props.placeholder, ctx]);

  useEffect(() => {
    ctx.view?.dispatch({ effects: attrs.reconfigure(contentAttrs(props)) });
    // Only what the attributes are made of.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.label, props.placeholder, props.oneLinePlaceholder, ctx]);

  // The catalogue landed after mount: chip the loaded text's skills, unless
  // the student has already typed. The caret and focus stay as they are.
  const skills = props.skills;
  useEffect(() => {
    const view = ctx.view;
    const initial = ctx.props.initialText;
    if (!view || !skills?.size || ctx.touched || !initial?.includes("/")) return;
    const next = layout(toChunks(initial, skills));
    if (next.text !== view.state.doc.toString() || sameChips(chipsOf(view.state), next.chips)) return;
    view.dispatch({ effects: setChips.of(next.chips), annotations: [unrecorded.of(true), quiet.of(true)] });
  }, [skills, ctx]);

  // The caller's draft changed from outside: show it, chips drawn, the caret
  // at its end (in its code, when it ends with a block).
  const draft = props.draft;
  useLayoutEffect(() => {
    const view = ctx.view;
    if (!view || draft == null || draft === ctx.draft) return;
    ctx.draft = draft;
    const next = layout(toChunks(draft, ctx.props.skills ?? undefined));
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: next.text },
      effects: setChips.of(next.chips),
      selection: { anchor: endOffset(next.text) },
      annotations: unrecorded.of(true),
    });
  }, [draft, ctx]);

  useImperativeHandle(props.ref, () => composerHandle(ctx), [ctx]);

  /** `onFocus` and `onBlur` for the box as a whole: focus moving between its
   *  text and its maths field is neither, nor is a field closing under
   *  focus, which goes back to the text. */
  const focusMoved = (e: FocusEvent<HTMLDivElement>, into: boolean) => {
    const field = (el: EventTarget | null) => el instanceof HTMLElement && el.classList.contains("cm-math-view-input");
    if (!field(e.target) && !field(e.relatedTarget)) return (into ? ctx.props.onFocus : ctx.props.onBlur)?.();
    const parent = host.current;
    if (e.relatedTarget instanceof Node && parent?.contains(e.relatedTarget)) return;
    if (into) return ctx.props.onFocus?.();
    window.setTimeout(() => {
      if (!parent?.contains(document.activeElement)) ctx.props.onBlur?.();
    }, 0);
  };

  const tall = props.tall;
  const style = {
    "--composer-max": tall ? `${tall.max}px` : undefined,
    "--composer-min": tall ? `${tall.fill ? tall.max : (tall.min ?? 16)}px` : undefined,
  } as CSSProperties;
  return (
    <div
      ref={host}
      data-composer-editor=""
      data-placeholder={props.placeholder}
      data-one-line={props.oneLinePlaceholder || undefined}
      className={cn("min-w-0", props.className)}
      style={style}
      onBlur={(e) => focusMoved(e, false)}
      onFocus={(e) => focusMoved(e, true)}
    />
  );
}
