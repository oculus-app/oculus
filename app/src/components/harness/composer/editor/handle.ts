import type { EditorView } from "@codemirror/view";

import type { MentionInputHandle } from "@/components/harness/mentions/types";
import {
  chunkText,
  dropAttachment,
  dropSkill,
  insertAt,
  normalize,
  toChunks,
  type Chunk,
  type LinkScan,
} from "@/components/harness/mentions/chunks";
import { appendAttachmentRefs, isImagePath } from "@/lib/harness/attachments";
import { joinDrafts, readCode, writeCode } from "@/lib/harness/codeDraft";
import { chunksOf, layout, setChips } from "./chips";
import { report, type EditorCtx } from "./ctx";
import { unrecorded } from "./history";
import { linkScan } from "./links";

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

/** The caret as a message offset; the end when the box has no focus. */
const caretOf = (view: EditorView) => (view.hasFocus ? view.state.selection.main.head : view.state.doc.length);

/** The mention box's handle. */
export function mentionHandle(ctx: EditorCtx): MentionInputHandle {
  const skills = () => ctx.props.skills ?? undefined;

  /** Swaps the token from message offset `start` to the caret for `insert`,
   *  then a space; the caret lands after the space. A token never holds a
   *  backtick, newline or chip, so it is in one text run. */
  function splice(start: number, insert: Chunk[]) {
    const view = ctx.view;
    if (!view) return;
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
      const chunks = chunksOf(view.state);
      if (chunks.some((c) => c.kind === "skill" && c.name === name)) return;
      const next = insertAt(chunks, caretOf(view), [{ kind: "skill", name }]);
      commit(view, next.chunks, next.caret, { focus: true });
    },
    removeSkill(name) {
      const view = ctx.view;
      if (!view) return;
      const chunks = chunksOf(view.state);
      const next = dropSkill(chunks, name, caretOf(view));
      if (next.chunks !== chunks) commit(view, next.chunks, next.caret, { focus: true });
    },
    insertAttachments(paths) {
      const view = ctx.view;
      if (!view || !paths.length) return;
      const next = insertAt(chunksOf(view.state), caretOf(view), paths.map((path) => ({ kind: "attachment" as const, path })));
      commit(view, next.chunks, next.caret, { focus: true });
    },
    removeAttachment(path) {
      const view = ctx.view;
      if (!view) return;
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
      commit(view, [], 0, { focus, record: false });
      ctx.history?.reset(view.state);
    },
    replace(text) {
      const view = ctx.view;
      if (!view) return;
      const next = toChunks(text, skills());
      commit(view, next, text.length, { focus: true, scan: "all" });
    },
    prepend(text) {
      const view = ctx.view;
      if (!view) return;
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
      const kept = chunksOf(view.state);
      const last = kept[kept.length - 1];
      if (last?.kind === "text") kept[kept.length - 1] = { kind: "text", text: last.text.trimEnd() };
      const head = kept.some((c) => chunkText(c).trim()) ? [...kept, { kind: "text" as const, text: "\n\n" }] : [];
      const next = normalize([...head, { kind: "text", text }]);
      commit(view, next, next.reduce((n, c) => n + chunkText(c).length, 0), { focus: true, scan: "all" });
    },
  };
}

/** A plain field holding `draft` (as code when it is one fence), the caret
 *  at its end. */
export function plainSet(ctx: EditorCtx, draft: string, focus = false) {
  const view = ctx.view;
  if (!view) return;
  ctx.plain.code = readCode(draft);
  const doc = ctx.plain.code?.code ?? draft;
  const change = minimalChange(view.state.doc.toString(), doc);
  view.dispatch({ changes: change, selection: { anchor: doc.length }, userEvent: "input.chip", scrollIntoView: true });
  // The same words as text or as code: only the draft changed.
  if (change.from === change.to && !change.insert) report(ctx, view);
  if (focus) view.focus();
}

/** A plain field's handle: `MentionInputHandle` less the chips. A file other
 *  than a picture is written into text as its path, and code takes none. */
export function plainHandle(ctx: EditorCtx): MentionInputHandle {
  const set = (draft: string, focus = false) => plainSet(ctx, draft, focus);
  const latest = () => ctx.plain.draft;
  return {
    insertMention() {},
    insertSkill() {},
    removeSkill() {},
    removeToken() {},
    pickedSkills: () => [],
    insertAttachments(paths) {
      const files = paths.filter((p) => !isImagePath(p));
      if (!files.length) return;
      if (readCode(latest())) ctx.props.onRefused?.();
      else set(appendAttachmentRefs(latest(), files));
    },
    removeAttachment(path) {
      set(latest().split(`\`${path}\``).join(""));
    },
    clear(focus) {
      set("", focus);
      if (ctx.view) ctx.history?.reset(ctx.view.state);
    },
    replace(text) {
      set(text, true);
    },
    prepend: (text) => set(joinDrafts(text, latest())),
    append(text) {
      const now = readCode(latest());
      if (now) set(writeCode(now.language, now.code ? `${now.code}\n${text}` : text));
      else set(latest().trim() ? `${latest().trimEnd()}\n\n${text}` : text);
    },
  };
}
