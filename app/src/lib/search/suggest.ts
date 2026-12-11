/**
 * "Did you mean": the query's misspelt words, corrected from the words the
 * thing being searched actually contains (`docs/retrieval.md`). Pure: the
 * vocabulary comes from `vocabulary.ts` (the library) or `buildVocabulary`
 * over text already loaded (Ed), and `englishWords.ts` says which words are
 * real.
 *
 * A word is left alone when it is known: some vocabulary word starts with it
 * (or contains it, for a surface that matches substrings), or it starts a
 * common English word, so a real word the course never uses ("matrices") is
 * not "corrected" and a half-typed one is not either. Short words, words with
 * a digit and stop words are skipped. An unknown word becomes the
 * closest vocabulary word, no more than one Damerau-Levenshtein edit away
 * (two from eight letters) and with the same first letter; a tie goes to the
 * more frequent word.
 */

/** `[word, times it occurs, reads as a name]`, the word lowercase. */
export type VocabEntry = readonly [word: string, count: number, proper?: boolean];

export interface Vocabulary {
  readonly counts: ReadonlyMap<string, number>;
  /** Words written with a capital wherever they occur: Fubini. */
  readonly proper: ReadonlySet<string>;
  /** A known word may be inside another word, not only start it. */
  readonly substring: boolean;
  readonly sorted: readonly string[];
  readonly byInitial: ReadonlyMap<string, readonly string[]>;
}

export interface WordList {
  /** Whether some word starts with `prefix`. */
  hasPrefix(prefix: string): boolean;
}

export interface Suggestion {
  /** The query with its misspelt words replaced. */
  query: string;
  /** `query` in runs, those that were replaced marked. */
  parts: readonly { text: string; changed: boolean }[];
  /** The replacement words alone. */
  words: readonly string[];
}

export function buildVocabulary(
  entries: Iterable<VocabEntry>,
  { substring = false }: { substring?: boolean } = {},
): Vocabulary {
  const counts = new Map<string, number>();
  const proper = new Set<string>();
  for (const [raw, count, isProper] of entries) {
    const word = raw.toLowerCase();
    counts.set(word, (counts.get(word) ?? 0) + count);
    if (isProper) proper.add(word);
  }
  const sorted = [...counts.keys()].sort();
  const byInitial = new Map<string, string[]>();
  for (const word of sorted) {
    const list = byInitial.get(word[0]);
    if (list) list.push(word);
    else byInitial.set(word[0], [word]);
  }
  return { counts, proper, substring, sorted, byInitial };
}

/** The words of every vocabulary together, their counts added. */
export function mergeVocabularies(
  vocabularies: readonly Vocabulary[],
  { substring = vocabularies.some((v) => v.substring) }: { substring?: boolean } = {},
): Vocabulary {
  const entries: VocabEntry[] = [];
  for (const v of vocabularies) {
    for (const [word, count] of v.counts) entries.push([word, count, v.proper.has(word)]);
  }
  return buildVocabulary(entries, { substring });
}

/** Words of at least `minLength` letters occurring `minCount` times in `texts`. */
export function vocabularyFromText(
  texts: Iterable<string>,
  { minCount = 2, ...options }: { minCount?: number; substring?: boolean } = {},
): Vocabulary {
  const counts = new Map<string, number>();
  for (const text of texts) {
    for (const match of text.toLowerCase().matchAll(/[a-z]{3,24}/g)) {
      counts.set(match[0], (counts.get(match[0]) ?? 0) + 1);
    }
  }
  return buildVocabulary([...counts].filter(([, n]) => n >= minCount), options);
}

/** Index of the first element of `sorted` that is not below `word`. */
function lowerBound(sorted: readonly string[], word: string): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < word) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Whether a word of `sorted` starts with `prefix`. */
export function sortedHasPrefix(sorted: readonly string[], prefix: string): boolean {
  const at = lowerBound(sorted, prefix);
  return at < sorted.length && sorted[at].startsWith(prefix);
}

function known(word: string, vocabulary: Vocabulary, english?: WordList | null): boolean {
  if (sortedHasPrefix(vocabulary.sorted, word)) return true;
  if (vocabulary.substring && vocabulary.sorted.some((w) => w.includes(word))) return true;
  return english?.hasPrefix(word) ?? false;
}

/** Words that are never worth correcting, four letters or longer. */
const STOP_WORDS = new Set(
  ("about above after again also because been before being between both could does doing down during each from "
    + "have having here into just like more most much only other over said same should some such than that their "
    + "them then there these they this those through under until very were what when where which while will with "
    + "would your").split(" "),
);

/** The edits (insert, delete, replace, swap two neighbours) between two words,
 *  or more than `max` when it is over. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let twoBack: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(
        prev[j] + 1,
        row[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d = Math.min(d, twoBack[j - 2] + 1);
      }
      row.push(d);
      if (d < best) best = d;
    }
    if (best > max) return max + 1;
    twoBack = prev;
    prev = row;
  }
  return prev[b.length];
}

/** The vocabulary word nearest `word`: fewest edits, then most frequent. */
function nearest(word: string, vocabulary: Vocabulary): string | null {
  const max = word.length >= 8 ? 2 : 1;
  let best: string | null = null;
  let bestDistance = max + 1;
  let bestCount = -1;
  for (const candidate of vocabulary.byInitial.get(word[0]) ?? []) {
    if (candidate === word) continue;
    const d = editDistance(word, candidate, Math.min(max, bestDistance));
    if (d > max) continue;
    const count = vocabulary.counts.get(candidate) ?? 0;
    if (d < bestDistance || (d === bestDistance && count > bestCount)) {
      best = candidate;
      bestDistance = d;
      bestCount = count;
    }
  }
  return best;
}

/** `word` in the way `typed` was written: SHOUTED, Capitalised, or plain; a
 *  name is capitalised whatever was typed. */
function inCase(word: string, typed: string, proper: boolean): string {
  if (typed.length > 1 && typed === typed.toUpperCase()) return word.toUpperCase();
  if (proper || typed[0] !== typed[0].toLowerCase()) return word[0].toUpperCase() + word.slice(1);
  return word;
}

const MAX_WORDS = 12;

/**
 * The query with its misspelt words corrected, or null when no word needs it
 * or none has a close match. `english` is the common English words, so a real
 * word is never corrected; without it only the vocabulary decides.
 */
export function suggestQuery(
  query: string,
  vocabulary: Vocabulary,
  english?: WordList | null,
): Suggestion | null {
  const pieces = query.split(/(\s+)/);
  const parts: { text: string; changed: boolean }[] = [];
  const words: string[] = [];
  let checked = 0;
  const add = (text: string, changed: boolean) => {
    if (text === "") return;
    const last = parts[parts.length - 1];
    if (last && !last.changed && !changed) last.text += text;
    else parts.push({ text, changed });
  };
  for (const piece of pieces) {
    // A word may carry punctuation round it: `"fractons",`.
    const [, lead = "", core = "", tail = ""] = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/su.exec(piece) ?? [];
    const lower = core.toLowerCase();
    let fixed: string | null = null;
    if (
      checked < MAX_WORDS
      && /^\p{L}{4,}$/u.test(core)
      && !STOP_WORDS.has(lower)
      && !known(lower, vocabulary, english)
    ) {
      checked++;
      const near = nearest(lower, vocabulary);
      if (near) fixed = inCase(near, core, vocabulary.proper.has(near));
    }
    if (fixed === null) {
      add(piece, false);
    } else {
      words.push(fixed);
      add(lead, false);
      add(fixed, true);
      add(tail, false);
    }
  }
  if (words.length === 0) return null;
  return { query: parts.map((p) => p.text).join(""), parts, words };
}
