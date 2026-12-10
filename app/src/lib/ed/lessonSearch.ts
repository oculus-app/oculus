import type { LibraryFileHit } from "@/lib/db";
import { humanizeSlug } from "@/lib/format/format";
import { frontNumber, frontString, splitFrontmatter } from "@/lib/markdown/frontmatter";
import { makeSnippet, type Snippet } from "@/lib/search/snippet";
import { isLessonDoc, parseLessonIndex, resolveBeside, slideKey, type LessonIndex } from "./lessons";
import { queryWords } from "./threads";

/** A synced lesson file and its text, as read from disk. */
export interface LessonSource {
  file: LibraryFileHit;
  markdown: string;
}

export interface LessonSlideText {
  file: LibraryFileHit;
  title: string;
  /** The slide's markdown without its front matter and Ed link. */
  text: string;
}

/** One lesson with every slide's text, for searching. */
export interface LessonDoc {
  /** The lesson's index file, or its first slide when no index was synced. */
  file: LibraryFileHit;
  lessonId: number;
  title: string;
  module: string | null;
  /** The index's front matter; null for a lesson file without any. */
  index: LessonIndex | null;
  slides: LessonSlideText[];
  /** Normalised title, module and every slide's title and text. */
  searchText: string;
}

export interface LessonMatch {
  doc: LessonDoc;
  /** The slide that says most of the words; null when only the lesson's own
   *  title or module do. */
  slide: LessonSlideText | null;
  /** 0: the lesson's title or module has every word; 1: a slide title does;
   *  2: the words are in slide text or spread across the lesson. */
  rank: 0 | 1 | 2;
}

const normalize = (text: string) => text.normalize("NFKC").toLowerCase();
const parentDir = (path: string) => path.slice(0, path.lastIndexOf("/"));
const OPEN_IN_ED = /^\[Open in Ed\]\([^)]*\)\s*$/gm;

function slideText(source: LessonSource): LessonSlideText {
  const { data, body } = splitFrontmatter(source.markdown);
  return {
    file: source.file,
    title: frontString(data.title) ?? humanizeSlug(source.file.filename),
    text: body.replace(OPEN_IN_ED, "").trim(),
  };
}

function makeDoc(
  file: LibraryFileHit,
  lessonId: number,
  title: string,
  module: string | null,
  index: LessonIndex | null,
  slides: LessonSlideText[],
): LessonDoc {
  const parts = [title, module ?? "", ...slides.flatMap((s) => [s.title, s.text])];
  return { file, lessonId, title, module, index, slides, searchText: normalize(parts.join("\n")) };
}

/**
 * Lessons from their synced files (docs/sync.md: an index
 * `Lessons/<id>-<slug>.md` and one file per slide in `Lessons/<id>-<slug>/`).
 * An index with front matter lists its slides, so its own body adds nothing;
 * one without holds the lesson's whole text. Slides whose index is missing
 * form a lesson of their own, titled by their front matter.
 */
export function buildLessonDocs(sources: readonly LessonSource[]): LessonDoc[] {
  const slidesOf = new Map<string, LessonSource[]>();
  for (const source of sources) {
    if (isLessonDoc(source.file)) continue;
    const dir = parentDir(source.file.relative_path);
    // Only a slide's own file: deeper files belong to a challenge's workspace.
    if (parentDir(dir).endsWith("/Lessons")) {
      slidesOf.set(dir, [...(slidesOf.get(dir) ?? []), source]);
    }
  }
  const sorted = (dir: string) =>
    (slidesOf.get(dir) ?? [])
      .sort((a, b) => a.file.filename.localeCompare(b.file.filename))
      .map(slideText);

  const docs: LessonDoc[] = [];
  const indexed = new Set<string>();
  for (const { file, markdown } of sources) {
    if (!isLessonDoc(file)) continue;
    const dir = file.relative_path.replace(/\.md$/, "");
    indexed.add(dir);
    const index = parseLessonIndex(markdown);
    const title = index?.title ?? humanizeSlug(file.filename);
    const lessonId = index?.lessonId ?? Number(/^(\d+)-/.exec(file.filename)?.[1] ?? 0);
    const slides = sorted(dir);
    if (!index) slides.unshift({ file, title, text: splitFrontmatter(markdown).body.trim() });
    docs.push(makeDoc(file, lessonId, title, index?.module ?? null, index, slides));
  }
  for (const [dir, group] of slidesOf) {
    if (indexed.has(dir)) continue;
    const slides = sorted(dir);
    const { data } = splitFrontmatter(group[0].markdown);
    const title = frontString(data.lesson) ?? humanizeSlug(dir.slice(dir.lastIndexOf("/") + 1));
    docs.push(makeDoc(slides[0].file, frontNumber(data.ed_lesson_id) ?? 0, title, null, null, slides));
  }
  return docs;
}

/**
 * The lessons that say every word of `query` somewhere in their title,
 * module, slide titles or slide text, as Ed Discussion's search matches a
 * thread (each word a substring of the whole). Best rank first, each rank in
 * the order `docs` came.
 */
export function searchLessonDocs(docs: readonly LessonDoc[], query: string): LessonMatch[] {
  const words = queryWords(query);
  if (!words.length) return [];
  const count = (text: string) => {
    const lower = normalize(text);
    return words.filter((w) => lower.includes(w)).length;
  };
  const hasAll = (text: string) => count(text) === words.length;
  const matches: LessonMatch[] = [];
  for (const doc of docs) {
    if (!words.every((w) => doc.searchText.includes(w))) continue;
    let slide: LessonSlideText | null = null;
    let best = 0;
    for (const s of doc.slides) {
      const n = count(`${s.title}\n${s.text}`);
      if (n > best) {
        best = n;
        slide = s;
      }
    }
    const rank = hasAll(`${doc.title}\n${doc.module ?? ""}`) ? 0
      : doc.slides.some((s) => hasAll(s.title)) ? 1 : 2;
    matches.push({ doc, slide, rank });
  }
  return matches.map((m, i) => ({ m, i })).sort((a, b) => a.m.rank - b.m.rank || a.i - b.i).map(({ m }) => m);
}

/** The plain-text passage a result shows: the matching slide's text, else the
 *  lesson's title and module, cut around the words. */
export function lessonSnippet({ doc, slide }: LessonMatch, words: readonly string[]): Snippet {
  return makeSnippet(slide?.text || [doc.title, doc.module].filter(Boolean).join(". "), words);
}

/**
 * The `&slide=` key (`slideKey`) that opens the lesson view at the matching
 * slide, or null when the lesson has no index listing it (a lesson file with
 * no front matter, slides without their index) or the match is no slide.
 */
export function matchedSlideKey(match: LessonMatch): string | null {
  const { index } = match.doc;
  if (!match.slide || !index || match.slide.file.id === match.doc.file.id) return null;
  const at = index.slides.findIndex(
    (s) => s.file != null && resolveBeside(match.doc.file.relative_path, s.file) === match.slide!.file.relative_path,
  );
  return at < 0 ? null : slideKey(index.slides[at], at);
}

/** A result as the Lessons tab shows it. */
export interface LessonResultRow {
  match: LessonMatch;
  snippet: Snippet;
  /** `&slide=` key of the matching slide, null when the lesson opens as is. */
  slideKey: string | null;
}

/** `query`'s matches in `docs`, each with its snippet and the slide to open at. */
export function lessonResults(docs: readonly LessonDoc[], query: string): LessonResultRow[] {
  const words = queryWords(query);
  return searchLessonDocs(docs, query).map((match) => ({
    match,
    snippet: lessonSnippet(match, words),
    slideKey: matchedSlideKey(match),
  }));
}
