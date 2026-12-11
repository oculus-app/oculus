import type { Cue } from "@/lib/lectures/media";

/** A moment of a lecture opened on purpose: a chat citation or a search hit.
 *  It rides in the lecture page's router state, never its URL or storage, and
 *  `seq` tells a second opening at the same moment from the first. */
export interface LectureMark {
  /** Lecture seconds, `from <= to`. */
  from: number;
  to: number;
  /** What the student typed; absent for a citation, which marks lines only. */
  phrase?: string;
  seq: number;
}

let markSeq = 0;

/** A mark for `from`–`to` (a missing or backwards `to` is the moment alone). */
export function newMark(from: number, to?: number, phrase?: string): LectureMark {
  const end = to != null && Number.isFinite(to) && to > from ? to : from;
  const text = phrase?.trim();
  return { from, to: end, phrase: text ? text : undefined, seq: ++markSeq };
}

/** The mark a lecture page was opened with, if its router state holds one. */
export function routeMark(state: unknown): LectureMark | undefined {
  const m = (state as { mark?: Partial<Record<keyof LectureMark, unknown>> } | null)?.mark;
  if (!m || typeof m !== "object") return undefined;
  const { from, to, phrase, seq } = m;
  if (typeof from !== "number" || typeof to !== "number" || typeof seq !== "number") return undefined;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return undefined;
  return { from, to, phrase: typeof phrase === "string" && phrase ? phrase : undefined, seq };
}

/** The cue indices `mark` covers, first to last, or null when none overlap.
 *  A cue overlaps when it ends after `from` and starts before `to`; a moment
 *  (`from === to`) marks the cue it falls in. */
export function markedCues(cues: readonly Cue[], mark: Pick<LectureMark, "from" | "to">): { first: number; last: number } | null {
  const to = Math.max(mark.to, mark.from + 0.001);
  let first = -1;
  let last = -1;
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    if (c.end > mark.from && c.start < to) {
      if (first < 0) first = i;
      last = i;
    } else if (first >= 0 && c.start >= to) break;
  }
  return first < 0 ? null : { first, last };
}

/** The runs of `text` that spell `phrase`, as `[start, end)` offsets. Exact
 *  phrase, not its words: case ignored, and any run of spaces or punctuation
 *  in the phrase matches any such run in the text ("Fubini's  theorem" finds
 *  "fubini's theorem" and "Fubini, s theorem"). */
export function phraseRanges(text: string, phrase: string): [number, number][] {
  const words = phrase.match(/[\p{L}\p{N}]+/gu);
  if (!words) return [];
  const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(escaped.join("[^\\p{L}\\p{N}]+"), "giu");
  const out: [number, number][] = [];
  for (const m of text.matchAll(re)) out.push([m.index, m.index + m[0].length]);
  return out;
}

/** How the band draws on list row `row`, where `rows` holds the cue index each
 *  row shows (a search filters them): whether the cue is in the band, whether
 *  it begins or ends the band as drawn (neighbouring rows outside it), and
 *  whether it is the band's first cue, which carries the screen-reader label. */
export function bandShape(
  rows: readonly number[],
  row: number,
  band: { first: number; last: number } | null,
): { marked: boolean; top: boolean; end: boolean; labelled: boolean } {
  const inBand = (cue: number | undefined) => !!band && cue != null && cue >= band.first && cue <= band.last;
  const cue = rows[row];
  const marked = inBand(cue);
  return {
    marked,
    top: marked && !inBand(rows[row - 1]),
    end: marked && !inBand(rows[row + 1]),
    labelled: marked && cue === band!.first,
  };
}
