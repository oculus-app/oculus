import { Annotation, StateField, type EditorState, type Range, type Transaction } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";

import { referenceRestClass } from "@/components/markdown/ReferencePreview";
import { linkChunks, type Chunk, type LinkScan } from "@/components/harness/mentions/chunks";
import { faviconFor } from "@/hooks/shell/useBrowserTabs";
import { parseLink } from "@/lib/harness/links";
import { cn } from "@/lib/utils";
import { useBrowserStore } from "@/stores/shell/browserStore";
import { blocksOf } from "./blocks";
import { chipsOf } from "./chips";

/**
 * Web links in the composer: text drawn as a link (a markdown link as its
 * words, its brackets and address hidden), edited as text. A link is drawn
 * when pasted or loaded, or once the space or line break after it is typed;
 * every edit checks the drawn ones again (`linkChunks`), so a space typed into
 * one splits it and an edit that leaves no link turns it back into prose.
 * Nothing in a code block is a link.
 */

/** How far a transaction looks for new links; see `LinkScan`. Left out, a
 *  paste scans everything, a typed space or break what it settled, and other
 *  typing nothing. */
export const linkScan = Annotation.define<LinkScan>();

/** A drawn link's range; typing at its end reaches into it, to be checked. */
const span = Decoration.mark({ inclusiveEnd: true });

function scanOf(tr: Transaction): LinkScan {
  const asked = tr.annotation(linkScan);
  if (asked) return asked;
  if (tr.isUserEvent("input.paste") || tr.isUserEvent("input.drop")) return "all";
  let settled = false;
  tr.changes.iterChanges((_fa, _ta, _fb, _tb, inserted) => {
    if (/\s/.test(inserted.toString())) settled = true;
  });
  return settled ? "settled" : "typed";
}

/** The doc as text, chip and drawn-link chunks, then re-checked. */
function relink(state: EditorState, drawn: DecorationSet, scan: LinkScan): DecorationSet {
  const chunks: Chunk[] = [];
  // Chips and code blocks are opaque: nothing in them is a link.
  const marks: { from: number; to: number; chip: boolean }[] = [
    ...chipsOf(state).map((c) => ({ from: c.from, to: c.to, chip: true })),
    ...blocksOf(state).map((b) => ({ from: b.from, to: b.to, chip: true })),
  ];
  const cursor = drawn.iter();
  for (; cursor.value; cursor.next()) {
    if (cursor.to > cursor.from) marks.push({ from: cursor.from, to: cursor.to, chip: false });
  }
  marks.sort((a, b) => a.from - b.from);
  const opaque: { to: number }[] = [];
  let at = 0;
  for (const m of marks) {
    if (m.from < at) continue;
    if (m.from > at) chunks.push({ kind: "text", text: state.sliceDoc(at, m.from) });
    chunks.push(m.chip ? { kind: "chip", path: "" } : { kind: "link", raw: state.sliceDoc(m.from, m.to) });
    if (m.chip) opaque.push(m);
    at = m.to;
  }
  if (at < state.doc.length) chunks.push({ kind: "text", text: state.sliceDoc(at) });
  const out: Range<Decoration>[] = [];
  at = 0;
  let chip = 0;
  for (const c of linkChunks(chunks, scan)) {
    if (c.kind === "chip") {
      at = opaque[chip++].to;
      continue;
    }
    const len = c.kind === "link" ? c.raw.length : c.kind === "text" ? c.text.length : 0;
    if (c.kind === "link") out.push(span.range(at, at + len));
    at += len;
  }
  return Decoration.set(out);
}

export const linkField = StateField.define<DecorationSet>({
  create: (state) => relink(state, Decoration.none, "all"),
  update(drawn, tr) {
    if (!tr.docChanged && !tr.annotation(linkScan)) return drawn;
    return relink(tr.state, drawn.map(tr.changes), scanOf(tr));
  },
});

const hidden = Decoration.replace({});

function linkMark(href: string, words: boolean): Decoration {
  const favicon = faviconFor(href, useBrowserStore.getState().favicons);
  return Decoration.mark({
    class: cn(referenceRestClass, "composer-link box-decoration-clone text-brand"),
    attributes: {
      "data-link": "",
      ...(words ? { "data-href": href } : {}),
      "data-icon": favicon ? "site" : "globe",
      ...(favicon ? { style: `--link-icon: url(${JSON.stringify(favicon)})` } : {}),
    },
  });
}

/** How each drawn link looks, and the hidden parts of a markdown one. */
function draw(state: EditorState): { marks: DecorationSet; hide: DecorationSet } {
  const marks: Range<Decoration>[] = [];
  const hide: Range<Decoration>[] = [];
  const cursor = state.field(linkField).iter();
  for (; cursor.value; cursor.next()) {
    const { from, to } = cursor;
    const link = parseLink(state.sliceDoc(from, to));
    if (!link) continue;
    if (link.label == null) {
      marks.push(linkMark(link.href, false).range(from, to));
      continue;
    }
    const words = from + 1 + link.label.length;
    hide.push(hidden.range(from, from + 1), hidden.range(words, to));
    marks.push(linkMark(link.href, true).range(from + 1, words));
  }
  return { marks: Decoration.set(marks, true), hide: Decoration.set(hide, true) };
}

const drawnLinks = StateField.define<{ marks: DecorationSet; hide: DecorationSet }>({
  create: draw,
  update: (value, tr) => (tr.state.field(linkField) === tr.startState.field(linkField) ? value : draw(tr.state)),
  provide: (f) => [
    EditorView.decorations.from(f, (v) => v.marks),
    EditorView.decorations.from(f, (v) => v.hide),
    EditorView.atomicRanges.of((view) => view.state.field(f).hide),
  ],
});

export const links = [linkField, drawnLinks];
