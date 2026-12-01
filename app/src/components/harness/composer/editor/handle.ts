import type { EditorView } from "@codemirror/view";

import type { MentionInputHandle } from "@/components/harness/mentions/types";
import {
  chunkText,
  dropAttachment,
  dropSkill,
  insertAt,
  normalize,
  oneBreak,
  pasteAt,
  toChunks,
  type Chunk,
  type LinkScan,
} from "@/components/harness/mentions/chunks";
import { emptyPair } from "@/components/documents/editor/math/mathContext";
import { chunksOf, layout, setChips } from "./chips";
import { endOffset, type EditorCtx } from "./ctx";
import { settleField } from "./field";
import { unrecorded } from "./history";
import { insertBlock } from "./insertBlock";
import { linkScan } from "./links";
import { mathsOf } from "./maths";

/** The one change that turns `from` into `to`: what they share at each end
 *  is left alone, so drawn links and the scroll keep their place. */
function minimalChange(from: string, to: string) {
  let start = 0;
  while (start < from.length && start < to.length && from[start] === to[start]) start++;
  let end = 0;
  while (end < from.length - start && end < to.length - start && from[from.length - 1 - end] === to[to.length - 1 - end]) end++;
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) };
}

/** Puts `chunks` in the box with the caret at message offset `caret`. Focus
 *  follows `focus`: true takes it, false leaves it, and left out keeps
 *  whatever the box had. */
export function commit(
  view: EditorView,
  chunks: Chunk[],
  caret: number,
  opts: { focus?: boolean; scan?: LinkScan; record?: boolean } = {},
) {
  const { text, chips } = layout(normalize(chunks));
  view.dispatch({
    changes: minimalChange(view.state.doc.toString(), text),
    effects: setChips.of(chips),
    selection: { anchor: Math.min(caret, text.length) },
    annotations: [linkScan.of(opts.scan ?? "typed"), ...(opts.record === false ? [unrecorded.of(true)] : [])],
    userEvent: "input.chip",
    scrollIntoView: true,
  });
  if (opts.focus) view.focus();
}

/** The caret as a message offset. The box keeps it while focus is away (a
 *  file dialog, a drop from Finder). */
const caretOf = (view: EditorView) => view.state.selection.main.head;

/** `chunks` with `atoms` put in at the caret, or just past the maths the
 *  caret is in (its field open or not), a block's on a line of their own:
 *  a chip in TeX would break the maths. */
function atCaret(view: EditorView, chunks: Chunk[], atoms: Chunk[]): { chunks: Chunk[]; caret: number } {
  const { state } = view;
  const pos = caretOf(view);
  // A block's edges are in it, as its field opens there.
  const maths = mathsOf(state).find((s) => (s.block ? pos >= s.from && pos <= state.doc.lineAt(s.to).to : pos >= s.texFrom && pos <= s.texTo));
  if (maths?.block) {
    const line = pasteAt(chunks, state.doc.lineAt(maths.to).to, [{ kind: "text", text: "\n" }]);
    return insertAt(line.chunks, line.caret, atoms);
  }
  return insertAt(chunks, maths ? maths.to : emptyPair(state, pos) ? pos + 1 : pos, atoms);
}

/** The box's handle. */
export function composerHandle(ctx: EditorCtx): MentionInputHandle {
  const skills = () => ctx.props.skills ?? undefined;

  /** Swaps the token from message offset `start` to the caret for `insert`,
   *  then a space; the caret lands after the space. A token never holds a
   *  backtick, newline or chip, so it is in one text run. */
  function splice(start: number, insert: Chunk[]) {
    const view = ctx.view;
    if (!view) return;
    settleField(view);
    const chunks = chunksOf(view.state);
    const caret = caretOf(view);
    let at = 0;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      const len = chunkText(c).length;
      if (c.kind === "text" && start >= at && caret <= at + len) {
        const head = c.text.slice(0, start - at);
        let tail = c.text.slice(caret - at);
        // Removing a token leaves one space where two would meet.
        if (!insert.length && /\s$/.test(head) && /^\s/.test(tail)) tail = tail.slice(1);
        const added: Chunk[] = insert.length ? [...insert, { kind: "text", text: " " }] : [];
        const next = [...chunks.slice(0, i), { kind: "text" as const, text: head }, ...added, { kind: "text" as const, text: tail }, ...chunks.slice(i + 1)];
        commit(view, next, start + added.reduce((n, a) => n + chunkText(a).length, 0), { focus: true });
        return;
      }
      at += len;
    }
  }

  return {
    insertMention(start, path) {
      splice(start, [{ kind: "chip", path }]);
    },
    insertSkill(start, name) {
      if (start != null) return splice(start, [{ kind: "skill", name }]);
      const view = ctx.view;
      if (!view) return;
      settleField(view);
      const chunks = chunksOf(view.state);
      if (chunks.some((c) => c.kind === "skill" && c.name === name)) return;
      const next = atCaret(view, chunks, [{ kind: "skill", name }]);
      commit(view, next.chunks, next.caret, { focus: true });
    },
    removeSkill(name) {
      const view = ctx.view;
      if (!view) return;
      settleField(view);
      const chunks = chunksOf(view.state);
      const next = dropSkill(chunks, name, caretOf(view));
      if (next.chunks !== chunks) commit(view, next.chunks, next.caret, { focus: true });
    },
    insertAttachments(paths) {
      const view = ctx.view;
      if (!view || !paths.length) return;
      settleField(view);
      const next = atCaret(view, chunksOf(view.state), paths.map((path) => ({ kind: "attachment" as const, path })));
      commit(view, next.chunks, next.caret, { focus: true });
    },
    insertBlock(kind, language, pickLanguage) {
      if (!ctx.view) return;
      settleField(ctx.view);
      insertBlock(ctx.view, kind, language, pickLanguage);
    },
    removeAttachment(path) {
      const view = ctx.view;
      if (!view) return;
      settleField(view);
      const chunks = chunksOf(view.state);
      const next = dropAttachment(chunks, path, caretOf(view));
      if (next.chunks !== chunks) commit(view, next.chunks, next.caret);
    },
    removeToken(start) {
      splice(start, []);
    },
    pickedSkills() {
      const view = ctx.view;
      if (!view) return [];
      return chunksOf(view.state).flatMap((c) => (c.kind === "skill" ? [c.name] : []));
    },
    clear(focus) {
      const view = ctx.view;
      if (!view) return;
      settleField(view);
      commit(view, [], 0, { focus, record: false });
      ctx.history?.reset(view.state);
    },
    replace(text) {
      const view = ctx.view;
      if (!view) return;
      settleField(view);
      const next = toChunks(text, skills());
      commit(view, next, endOffset(oneBreak(text)), { focus: true, scan: "all" });
    },
    prepend(text) {
      const view = ctx.view;
      if (!view) return;
      settleField(view);
      const kept = chunksOf(view.state);
      const back = toChunks(text);
      const hasKept = kept.some((c) => chunkText(c));
      commit(view, [...back, ...(hasKept ? [{ kind: "text" as const, text: "\n\n" }, ...kept] : [])], back.reduce((n, c) => n + chunkText(c).length, 0), {
        focus: true,
        scan: "all",
      });
    },
    append(text) {
      const view = ctx.view;
      if (!view) return;
      settleField(view);
      const kept = chunksOf(view.state);
      const last = kept[kept.length - 1];
      if (last?.kind === "text") kept[kept.length - 1] = { kind: "text", text: last.text.trimEnd() };
      const head = kept.some((c) => chunkText(c).trim()) ? [...kept, { kind: "text" as const, text: "\n\n" }] : [];
      const next = normalize([...head, { kind: "text", text: oneBreak(text) }]);
      commit(view, next, next.reduce((n, c) => n + chunkText(c).length, 0), { focus: true, scan: "all" });
    },
  };
}
