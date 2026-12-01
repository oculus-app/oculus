import { splitLibraryPaths } from "@/lib/files/libraryPaths";
import { attachmentPath } from "@/lib/harness/attachments";
import { splitLinks } from "@/lib/harness/links";
import { skillText, splitSkillTokens } from "@/lib/harness/skills";

/** A composer message as runs of text with atomic mentions (a mention is only
 *  its path), atomic attachments (only their `./attachments/…` path, as the
 *  message spells it), atomic skills (only their name) and links (their text
 *  as written, which the caret edits like any other). The editor holds the
 *  message text itself; these are what its chips and links are made from and
 *  what the structural edits (`insertAt`, `dropSkill`, …) work on. */
export type Chunk =
  | { kind: "text"; text: string }
  | { kind: "chip"; path: string }
  | { kind: "attachment"; path: string }
  | { kind: "skill"; name: string }
  | { kind: "link"; raw: string };

/** A chunk drawn as one chip: atomic to the caret and to Backspace. */
export type AtomChunk = Extract<Chunk, { kind: "chip" | "attachment" | "skill" }>;

/** A mention as the message spells it: the backticked path `oculus read` takes. */
export function chipText(path: string): string {
  return `\`${path}\``;
}

export function isAtomic(c: Chunk): c is AtomChunk {
  return c.kind !== "text" && c.kind !== "link";
}

export function chunkText(c: Chunk): string {
  if (c.kind === "chip" || c.kind === "attachment") return chipText(c.path);
  if (c.kind === "skill") return skillText(c.name);
  return c.kind === "link" ? c.raw : c.text;
}

export function chunksText(chunks: Chunk[]): string {
  return chunks.map(chunkText).join("");
}

/** Stands in for each character of a picked skill in `maskedText`. */
const MASK = "￼";

/** `chunksText` with every picked skill's characters masked, same length: a
 *  chip reads as `/name`, which must not open the `/` menu again. */
export function maskedText(chunks: Chunk[]): string {
  return chunks.map((c) => (c.kind === "skill" ? MASK.repeat(chunkText(c).length) : chunkText(c))).join("");
}

/** No empty or adjacent text runs. */
export function normalize(chunks: Chunk[]): Chunk[] {
  const out: Chunk[] = [];
  for (const c of chunks) {
    if (c.kind !== "text") {
      out.push(c);
      continue;
    }
    if (!c.text) continue;
    const last = out[out.length - 1];
    if (last?.kind === "text") out[out.length - 1] = { kind: "text", text: last.text + c.text };
    else out.push(c);
  }
  return out;
}

/** Every line break as `\n`, as CodeMirror holds them: a `\r` would put
 *  every offset after it one off. */
export const oneBreak = (text: string) => text.replace(/\r\n?/g, "\n");

/** Text back into chunks via `splitLibraryPaths`, so a restored draft chips the
 *  same runs a sent message does, and its links draw as links. An attachment
 *  keeps the message's spelling of its path. A `/name` word becomes a skill
 *  chip only when `skills` (the installed catalogue) holds it. */
export function toChunks(text: string, skills?: ReadonlySet<string>): Chunk[] {
  const paths = splitLibraryPaths(oneBreak(text)).flatMap((p): Chunk[] => {
    if (p.kind === "path") return [{ kind: "chip", path: p.path }];
    if (p.kind === "image" || p.kind === "attachment") return [{ kind: "attachment", path: p.raw }];
    if (!skills?.size) return [{ kind: "text", text: p.text }];
    return splitSkillTokens(p.text, skills);
  });
  return linkChunks(paths);
}

/** How far `linkChunks` looks for new links in prose: every link (`all`, a
 *  paste or restored draft), those a typed space has ended (`settled`, see
 *  `splitLinks`), or none (`typed`, a keystroke mid-word). */
export type LinkScan = "all" | "settled" | "typed";

/** The links in the text, as chunks; the message text does not change. An
 *  existing link is checked again, as typing may have reached into it: a
 *  space or trailing comma splits it, and one no longer a link is prose. */
export function linkChunks(chunks: Chunk[], scan: LinkScan = "all"): Chunk[] {
  return chunks.flatMap((c): Chunk[] => {
    if (c.kind === "link") return splitLinks(c.raw);
    if (c.kind === "text" && scan !== "typed") return splitLinks(c.text, scan === "settled");
    return [c];
  });
}

/** The chunks before and after message offset `offset`; an offset at the exact
 *  start of a chip splits before it, while one strictly inside goes after. */
function splitAt(chunks: Chunk[], offset: number): [Chunk[], Chunk[]] {
  let at = 0;
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    const len = chunkText(c).length;
    if (offset < at + len || (c.kind === "text" && offset === at + len)) {
      if (c.kind !== "text") {
        if (offset === at) return [chunks.slice(0, i), chunks.slice(i)];
        return [chunks.slice(0, i + 1), chunks.slice(i + 1)];
      }
      const cut = offset - at;
      return [
        [...chunks.slice(0, i), { kind: "text", text: c.text.slice(0, cut) }],
        [{ kind: "text", text: c.text.slice(cut) }, ...chunks.slice(i + 1)],
      ];
    }
    at += len;
  }
  return [chunks, []];
}

/** `insert` placed at message offset `offset` (the caret), each chip a space
 *  from its neighbours, and the caret after the last and its space. */
export function insertAt(chunks: Chunk[], offset: number, insert: Chunk[]): { chunks: Chunk[]; caret: number } {
  const [before, after] = splitAt(chunks, offset);
  const head = chunksText(before);
  const tail = chunksText(after);
  const added: Chunk[] = [];
  if (head && !/\s$/.test(head)) added.push({ kind: "text", text: " " });
  insert.forEach((c, i) => {
    if (i) added.push({ kind: "text", text: " " });
    added.push(c);
  });
  if (!/^\s/.test(tail)) added.push({ kind: "text", text: " " });
  const next = normalize([...before, ...added, ...after]);
  return { chunks: next, caret: head.length + chunksText(added).length };
}

/** Whether a chip would touch a non-space where `left` meets `right`. */
function gluesChip(left: Chunk[], right: Chunk[]): boolean {
  const l = left[left.length - 1];
  const r = right[0];
  if (!l || !r) return false;
  const lText = chunkText(l);
  const rText = chunkText(r);
  if (!lText || !rText || /\s$/.test(lText) || /^\s/.test(rText)) return false;
  return isAtomic(l) || isAtomic(r);
}

/** `insert` placed at message offset `offset` as copied; where a chip would
 *  meet a word or another chip, a space keeps them apart. The caret lands
 *  after it. */
export function pasteAt(chunks: Chunk[], offset: number, insert: Chunk[]): { chunks: Chunk[]; caret: number } {
  const [before, after] = splitAt(chunks, offset);
  const lead = normalize(before);
  const tail = normalize(after);
  const body = normalize(insert);
  const space: Chunk = { kind: "text", text: " " };
  const added = [...(gluesChip(lead, body) ? [space] : []), ...body, ...(gluesChip(body, tail) ? [space] : [])];
  return { chunks: normalize([...lead, ...added, ...tail]), caret: chunksText(lead).length + chunksText(added).length };
}

/** Every matching chip taken out, one space closing each gap; the caret moves
 *  back by what went before it. */
function dropChips(chunks: Chunk[], match: (c: Chunk) => boolean, caret: number): { chunks: Chunk[]; caret: number } {
  const text = chunksText(chunks);
  const cuts: [number, number][] = [];
  let at = 0;
  for (const c of chunks) {
    const len = chunkText(c).length;
    if (match(c)) {
      let [from, to] = [at, at + len];
      const before = text.slice(0, from);
      const after = text.slice(to);
      if (after.startsWith(" ") && (!before || /\s$/.test(before))) to += 1;
      else if (before.endsWith(" ") && (!after || after.startsWith("\n"))) from -= 1;
      cuts.push([from, to]);
    }
    at += len;
  }
  if (!cuts.length) return { chunks, caret };
  const out: Chunk[] = [];
  at = 0;
  for (const c of chunks) {
    const len = chunkText(c).length;
    const start = at;
    at += len;
    if (c.kind !== "text") {
      if (!cuts.some(([from, to]) => from <= start && start + len <= to)) out.push(c);
      continue;
    }
    let kept = "";
    for (let k = 0; k < c.text.length; k++) {
      const pos = start + k;
      if (!cuts.some(([from, to]) => pos >= from && pos < to)) kept += c.text[k];
    }
    out.push({ kind: "text", text: kept });
  }
  let moved = caret;
  for (const [from, to] of merge(cuts)) {
    if (caret >= to) moved -= to - from;
    else if (caret > from) moved -= caret - from;
  }
  return { chunks: normalize(out), caret: moved };
}

/** Every chip of the attachment `raw` (any spelling) taken out, one space
 *  closing each gap; the caret moves back by what went before it. */
export function dropAttachment(chunks: Chunk[], raw: string, caret: number): { chunks: Chunk[]; caret: number } {
  const target = attachmentPath(raw);
  return dropChips(chunks, (c) => c.kind === "attachment" && attachmentPath(c.path) === target, caret);
}

/** Every chip of the skill `name` taken out, one space closing each gap; the
 *  caret moves back by what went before it. */
export function dropSkill(chunks: Chunk[], name: string, caret: number): { chunks: Chunk[]; caret: number } {
  return dropChips(chunks, (c) => c.kind === "skill" && c.name === name, caret);
}

/** Ranges in order, overlapping ones joined. */
function merge(ranges: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [from, to] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}
