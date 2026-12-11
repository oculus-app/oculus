import { describe, expect, test } from "bun:test";
import type { LibraryFileHit } from "@/lib/db";
import { buildLessonDocs, lessonResults, searchLessonDocs, type LessonSource } from "@/lib/ed/lessonSearch";

const DIR = "courses/COMP10001/Course/Lessons";
let nextId = 1;
const source = (relative_path: string, markdown: string): LessonSource => ({
  file: {
    id: nextId++, subject_id: 7, subject_code: "COMP10001", relative_path,
    filename: relative_path.slice(relative_path.lastIndexOf("/") + 1),
  } as LibraryFileHit,
  markdown,
});

const index = (id: number, title: string, module: string) =>
  source(`${DIR}/${id}-${title.toLowerCase().replace(/\W+/g, "-")}.md`,
    `---\ned_lesson_id: ${id}\ntitle: "${title}"\nmodule: "${module}"\nslides:\n  - {"id":1,"title":"x"}\n---\n# ${title}\n\n[Open in Ed](https://edstem.org/x)\n\n1. [Slide](a.md)`);
const slide = (id: number, slug: string, n: number, title: string, body: string) =>
  source(`${DIR}/${id}-${slug}/0${n}-${title.toLowerCase().replace(/\W+/g, "-")}.md`,
    `---\ned_slide_id: ${id}${n}\ned_lesson_id: ${id}\ntitle: "${title}"\n---\n# ${title}\n\n[Open in Ed](https://edstem.org/y)\n\n${body}`);

const sources = [
  index(10, "Unary operators", "Worksheet 1"),
  slide(10, "unary-operators", 1, "What is unary", "The operators `+` and `-` work with one number."),
  slide(10, "unary-operators", 2, "Negation", "Putting a minus sign in front changes the sign."),
  index(11, "Strings", "Worksheet 2"),
  slide(11, "strings", 1, "Slicing", "Use square brackets to slice a string, as in `s[1:3]`."),
  // A challenge's workspace file sits deeper and is not lesson text.
  source(`${DIR}/11-strings/01-slicing/starter.md`, "secret workspace words"),
  // A lesson file with no front matter holds its whole text.
  source(`${DIR}/12-notes.md`, "# Notes\n\nTuples are immutable sequences."),
  // Slides whose index was never synced.
  slide(13, "orphan", 1, "Loose slide", "Dictionaries map keys to values."),
];

describe("lesson search", () => {
  const docs = buildLessonDocs(sources);

  test("builds a lesson per index, a plain file, and slides left without an index", () => {
    expect(docs.map((d) => [d.lessonId, d.title, d.slides.length]))
      .toEqual([[10, "Unary operators", 2], [11, "Strings", 1], [12, "Notes", 1], [13, "Orphan", 1]]);
    expect(docs[0].module).toBe("Worksheet 1");
    expect(docs[0].searchText).not.toContain("edstem");
    expect(docs.some((d) => d.searchText.includes("secret workspace"))).toBe(false);
  });

  test("every word must be somewhere in the lesson, in any order and case", () => {
    expect(searchLessonDocs(docs, "SIGN minus").map((m) => m.doc.lessonId)).toEqual([10]);
    expect(searchLessonDocs(docs, "worksheet unary").map((m) => m.doc.lessonId)).toEqual([10]);
    expect(searchLessonDocs(docs, "unary slice")).toEqual([]);
    expect(searchLessonDocs(docs, "   ")).toEqual([]);
  });

  test("names the slide that says the words, or none when only the title does", () => {
    expect(searchLessonDocs(docs, "slice string")[0].slide?.title).toBe("Slicing");
    expect(searchLessonDocs(docs, "negation")[0].slide?.title).toBe("Negation");
    expect(searchLessonDocs(docs, "strings worksheet")[0].slide).toBeNull();
    expect(searchLessonDocs(docs, "tuples")[0].slide?.file.filename).toBe("12-notes.md");
  });

  test("ranks a title hit before a slide title, before body text", () => {
    const more = buildLessonDocs([
      index(20, "Loops", "Week 3"), slide(20, "loops", 1, "Counting", "Use range to count."),
      index(21, "Functions", "Week 4"), slide(21, "functions", 1, "Range", "range is a function."),
      index(22, "Range queries", "Week 5"), slide(22, "range-queries", 1, "Intro", "Nothing here."),
    ]);
    expect(searchLessonDocs(more, "range").map((m) => [m.doc.lessonId, m.rank])).toEqual([[22, 0], [21, 1], [20, 2]]);
  });
});

describe("lessons tab results", () => {
  const listed = (id: number, slug: string, title: string) =>
    source(`${DIR}/${id}-${slug}.md`,
      `---\ned_lesson_id: ${id}\ntitle: "${title}"\nslides:\n  - {"id":501,"title":"Intro","file":"${id}-${slug}/01-intro.md"}\n  - {"id":502,"title":"Slicing","file":"${id}-${slug}/02-slicing.md"}\n---\n# ${title}`);
  const docs = buildLessonDocs([
    listed(30, "text", "Text"),
    slide(30, "text", 1, "Intro", "Welcome."),
    source(`${DIR}/30-text/02-slicing.md`,
      "---\nlesson: x\ntitle: \"Slicing\"\n---\n[Open in Ed](https://edstem.org/z)\n\nUse **brackets** and $s_{1}$ to slice $x^2$ strings."),
    index(31, "Bare", "Week 1"),
  ]);

  test("a result carries a plain snippet with the words marked, and the slide's key", () => {
    const [row] = lessonResults(docs, "slice brackets");
    expect(row.match.doc.lessonId).toBe(30);
    expect(row.slideKey).toBe("502");
    expect(row.snippet.text).not.toContain("**");
    expect(row.snippet.text).not.toContain("$");
    expect(row.snippet.ranges.map((r) => row.snippet.text.slice(r.start, r.end).toLowerCase())).toEqual(["brackets", "slice"]);
  });

  test("a lesson matched by its title opens as it is, and no words or no match give none", () => {
    expect(lessonResults(docs, "text")[0].slideKey).toBeNull();
    expect(lessonResults(docs, "")).toEqual([]);
    expect(lessonResults(docs, "slice zebra")).toEqual([]);
  });
});
